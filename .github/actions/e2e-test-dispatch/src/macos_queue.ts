import type { Gh } from "./github.ts";
import type { Env, Io } from "./io.ts";
import { envValue } from "./io.ts";

/**
 * Makes the wait for a macOS runner visible on the pull request, for the v2 lanes that run on macOS.
 *
 * GitHub runs at most N macOS jobs at once for the whole account (50 on Enterprise) and queues the rest, with nothing
 * on the pull request to say so. Two actions use the lane's own commit status, which stays pending throughout:
 *
 *   macos-capacity  before the lane creates its servers: counts the macOS jobs running or queued in the repositories
 *                   named, and holds the lane back, posting how many are in use, until at least 20 are free (or all it needs, if fewer). It is an
 *                   estimate, two lanes can both see room, so it only ever delays: it gives up after a time limit, and
 *                   any error lets the lane go on.
 *   macos-watch     while the lane's macOS jobs run: reads their state from this run and posts how many have started
 *                   and how many are still queued, until none is queued.
 */

const STATUS_DESCRIPTION_MAX = 140;
const DEFAULT_LIMIT = 50;
/** The free macOS runners a lane waits for before it goes on, or all it needs when that is fewer. */
export const MIN_FREE_RUNNERS = 20;
const DEFAULT_POLL_SECONDS = 60;
const DEFAULT_MAX_WAIT_MINUTES = 60;
const RUNS_PER_PAGE = 100;
const MAX_RUN_PAGES = 3;
const JOB_FETCH_BATCH = 10;
const REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** The part of a workflow job these actions read. */
export interface Job {
    name: string;
    status: string;
    labels: string[];
}

/** How many macOS jobs are running and how many wait for a runner. */
export interface MacosUse {
    running: number;
    queued: number;
}

/** What the capacity check decided on one look. */
export interface CapacityDecision {
    proceed: boolean;
    description: string;
}

export function isMacosJob(job: Job): boolean {
    return job.labels.some((label) => label.startsWith("macos-"));
}

/** A status description GitHub accepts: at most 140 characters. */
export function clampDescription(text: string): string {
    return text.length <= STATUS_DESCRIPTION_MAX ? text : `${text.slice(0, STATUS_DESCRIPTION_MAX - 1)}…`;
}

function asObject(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function parseJobs(body: unknown): Job[] {
    const jobs = asObject(body).jobs;
    if (!Array.isArray(jobs)) return [];
    return jobs.map((raw) => {
        const job = asObject(raw);
        const labels = Array.isArray(job.labels) ? job.labels.filter((l): l is string => typeof l === "string") : [];
        return {
            name: typeof job.name === "string" ? job.name : "",
            status: typeof job.status === "string" ? job.status : "",
            labels,
        };
    });
}

/** The jobs of the latest attempt of one run. */
export async function runJobs(gh: Gh, repo: string, runId: number | string): Promise<Job[]> {
    return parseJobs(await gh.json(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`));
}

async function activeRunIds(gh: Gh, repo: string, status: "queued" | "in_progress"): Promise<number[]> {
    const ids: number[] = [];
    for (let page = 1; page <= MAX_RUN_PAGES; page++) {
        const body = asObject(
            await gh.json(`/repos/${repo}/actions/runs?status=${status}&per_page=${RUNS_PER_PAGE}&page=${page}`),
        );
        const runs = Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
        for (const run of runs) {
            const id = asObject(run).id;
            if (typeof id === "number") ids.push(id);
        }
        if (runs.length < RUNS_PER_PAGE) break;
    }
    return ids;
}

/** The macOS jobs running or queued across the runs of one repository that are not finished. */
export async function countMacosUse(gh: Gh, repo: string): Promise<MacosUse> {
    const ids = [
        ...new Set([...(await activeRunIds(gh, repo, "in_progress")), ...(await activeRunIds(gh, repo, "queued"))]),
    ];
    const use: MacosUse = { running: 0, queued: 0 };
    for (let i = 0; i < ids.length; i += JOB_FETCH_BATCH) {
        const batch = await Promise.all(ids.slice(i, i + JOB_FETCH_BATCH).map((id) => runJobs(gh, repo, id)));
        for (const job of batch.flat()) {
            if (!isMacosJob(job)) continue;
            if (job.status === "in_progress") use.running++;
            else if (job.status === "queued" || job.status === "waiting" || job.status === "pending") use.queued++;
        }
    }
    return use;
}

/**
 * Decides whether enough macOS runners are free, and the status description for it. A lane goes on once
 * MIN_FREE_RUNNERS are free, or all it needs if that is fewer: the rest of its workers may queue a little, and the
 * watcher says so.
 */
export function decideCapacity(use: MacosUse, need: number, limit: number, scope: string): CapacityDecision {
    const inUse = use.running + use.queued;
    const free = Math.max(0, limit - inUse);
    const required = Math.min(need, MIN_FREE_RUNNERS);
    if (free >= required) {
        return {
            proceed: true,
            description: clampDescription(
                `macOS runners available: ${free} free (${inUse} of ${limit} in use), ${scope}`,
            ),
        };
    }
    const queued = use.queued > 0 ? `, ${use.queued} queued` : "";
    return {
        proceed: false,
        description: clampDescription(
            `Waiting for macOS runners: ${inUse} of ${limit} in use${queued}; ${required} must be free (${scope})`,
        ),
    };
}

/** The part of the lane's own job list the watcher reports on. */
export interface WatchState {
    total: number;
    started: number;
    queued: number;
}

export function watchState(jobs: Job[], prefix: string): WatchState {
    const mine = jobs.filter((job) => job.name.includes(prefix) && isMacosJob(job));
    const queued = mine.filter((job) => job.status !== "in_progress" && job.status !== "completed").length;
    return { total: mine.length, queued, started: mine.length - queued };
}

export function watchDescription(state: WatchState, waitedMinutes: number): string {
    if (state.queued === 0) {
        return clampDescription(`Running on macOS: ${state.started} of ${state.total} workers started`);
    }
    return clampDescription(
        `Waiting for macOS runners: ${state.started} of ${state.total} workers started, ${state.queued} queued (${waitedMinutes} min)`,
    );
}

function positiveInt(value: string, fallback: number): number {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** The repositories to count in, from a comma-separated list; anything that is not owner/name is dropped. */
export function parseRepos(list: string): string[] {
    return list
        .split(",")
        .map((repo) => repo.trim())
        .filter((repo) => REPO.test(repo));
}

async function postPending(gh: Gh, repo: string, sha: string, context: string, description: string, url: string) {
    await gh.post(`/repos/${repo}/statuses/${sha}`, { state: "pending", context, description, target_url: url });
}

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the capacity check needs besides the environment, so tests control time and the other repositories. */
export interface Deps {
    /** The repositories to count in, each with a client whose token can read its runs. */
    countRepos: Array<{ repo: string; gh: Gh }>;
    sleep?: Sleep;
    now?: () => number;
}

/** Waits, with the lane's status as the report, until enough macOS runners are free or time is up. */
export async function macosCapacity(env: Env, gh: Gh, io: Io, deps: Deps): Promise<void> {
    const repo = envValue(env, "REPO");
    const sha = envValue(env, "SHA");
    const context = envValue(env, "CONTEXT");
    const url = envValue(env, "URL");
    const need = positiveInt(envValue(env, "NEED"), 1);
    const limit = positiveInt(envValue(env, "LIMIT"), DEFAULT_LIMIT);
    const pollMs = positiveInt(envValue(env, "POLL_SECONDS"), DEFAULT_POLL_SECONDS) * 1000;
    const maxWaitMs = positiveInt(envValue(env, "MAX_WAIT_MINUTES"), DEFAULT_MAX_WAIT_MINUTES) * 60_000;
    const sleep = deps.sleep ?? realSleep;
    const now = deps.now ?? Date.now;
    const scope = deps.countRepos.map(({ repo: name }) => name.split("/")[1]).join(" + ");
    const started = now();
    let lastPosted = "";

    const post = async (description: string) => {
        if (description === lastPosted) return;
        lastPosted = description;
        if (context) await postPending(gh, repo, sha, context, description, url);
    };

    for (;;) {
        let decision: CapacityDecision;
        try {
            const total: MacosUse = { running: 0, queued: 0 };
            for (const { repo: name, gh: client } of deps.countRepos) {
                // One repository at a time: the same token's secondary rate limit counts concurrent calls.
                const use = await countMacosUse(client, name);
                total.running += use.running;
                total.queued += use.queued;
            }
            decision = decideCapacity(total, need, limit, scope);
        } catch (error) {
            io.notice(`could not count macOS jobs, continuing without waiting: ${String(error)}`);
            return;
        }
        io.log(decision.description);
        if (decision.proceed) return;
        try {
            await post(decision.description);
        } catch (error) {
            io.notice(`could not post the waiting status: ${String(error)}`);
        }
        if (now() - started >= maxWaitMs) {
            io.notice(
                `still fewer than ${Math.min(need, MIN_FREE_RUNNERS)} free macOS runners after ${maxWaitMs / 60_000} min; continuing`,
            );
            try {
                await post(
                    clampDescription(`Continuing without waiting any longer; macOS runners may queue (${scope})`),
                );
            } catch {
                // The status is a courtesy; the lane goes on without it.
            }
            return;
        }
        await sleep(pollMs);
    }
}

/**
 * Reports, on the lane's status, how many of the lane's macOS jobs of this run have started and how many still wait
 * for a runner, until none waits. The jobs appear once the lane's earlier jobs finish, so it first waits for them.
 */
export async function macosWatch(env: Env, gh: Gh, io: Io, deps: Pick<Deps, "sleep" | "now"> = {}): Promise<void> {
    const repo = envValue(env, "REPO");
    const runId = envValue(env, "RUN_ID");
    const sha = envValue(env, "SHA");
    const context = envValue(env, "CONTEXT");
    const url = envValue(env, "URL");
    const prefix = envValue(env, "JOB_PREFIX");
    const pollMs = positiveInt(envValue(env, "POLL_SECONDS"), 30) * 1000;
    const maxWaitMs = positiveInt(envValue(env, "MAX_WAIT_MINUTES"), 180) * 60_000;
    const sleep = deps.sleep ?? realSleep;
    const now = deps.now ?? Date.now;
    const started = now();
    let lastPosted = "";

    while (now() - started < maxWaitMs) {
        try {
            const state = watchState(await runJobs(gh, repo, runId), prefix);
            if (state.total > 0) {
                const description = watchDescription(state, Math.floor((now() - started) / 60_000));
                if (description !== lastPosted && context) {
                    lastPosted = description;
                    await postPending(gh, repo, sha, context, description, url);
                }
                io.log(description);
                if (state.queued === 0) return;
            }
        } catch (error) {
            // A courtesy report: a failed read or post is tried again at the next look.
            io.notice(`macOS queue watch: ${String(error)}`);
        }
        await sleep(pollMs);
    }
    io.notice("macOS queue watch stopped: time limit reached");
}
