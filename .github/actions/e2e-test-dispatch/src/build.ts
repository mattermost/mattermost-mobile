import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { Lane, Pull } from "./common.ts";
import {
    LANES,
    PR_NUMBER,
    REPO_NAME,
    SERVER_IMAGE,
    SHA,
    TRUSTED,
    deviceInputs,
    firstBadLane,
    isLane,
    laneContext,
    laneLabel,
    repoPath,
} from "./common.ts";
import { GitHubError } from "./github.ts";
import type { Gh } from "./github.ts";
import { Halt, envValue } from "./io.ts";
import type { Env, Io } from "./io.ts";
import { laneReportURL } from "./report-url.ts";
import { BUILD_NAME_OF } from "./manifest.ts";

export const TARGETS = ["ios", "android-detox", "android-maestro"] as const;
export type Target = (typeof TARGETS)[number];

/**
 * One commit status per build, e2e-test/<ios|android>-<release|debug|simulator>-build. The iOS app,
 * fastlane's simulator lane (the Release configuration for the iphonesimulator SDK), is shared by detox-ios,
 * detox-ipad, maestro-ios and detox-ios-sso. The Detox APKs (also detox-android-sso's) are detox/.detoxrc.json's android.debug, the Maestro APK a release build.
 */
export const BUILD_CONTEXT: Record<Target, string> = {
    ios: `e2e-test/${BUILD_NAME_OF.ios}`,
    "android-detox": `e2e-test/${BUILD_NAME_OF["android-detox"]}`,
    "android-maestro": `e2e-test/${BUILD_NAME_OF["android-maestro"]}`,
};

const LANE_TARGET: Record<Lane, Target> = {
    "detox-ios": "ios",
    "detox-ipad": "ios",
    "maestro-ios": "ios",
    "detox-android": "android-detox",
    "maestro-android": "android-maestro",
    "detox-ios-sso": "ios",
    "detox-android-sso": "android-detox",
};

/** The job name inside e2e-test-build.yml. The calling job's name comes first: "<caller> / <job>". */
const BUILD_JOB: Record<Target, string> = {
    ios: "build-ios-simulator",
    "android-detox": "build-android-apk",
    "android-maestro": "build-android-apk-maestro",
};
const FINGERPRINT_JOB = "Compute build fingerprint";

const BUILD_NAME: Record<Target, string> = {
    ios: "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso",
    "android-detox": "Android Detox debug APKs for detox-android, detox-android-sso",
    "android-maestro": "Android Maestro release APK",
};

/** The artifact e2e-test-build.yml uploads, which the lane templates download by run id. */
export function artifactName(target: Target, runId: string): string {
    const prefix = {
        ios: "ios-build-simulator",
        "android-detox": "android-build-files",
        "android-maestro": "android-maestro-build-files",
    };
    return `${prefix[target]}-${runId}`;
}

export const FINGERPRINT = /^[0-9a-f]{64}$/;
const RUN_ID = /^[1-9][0-9]{0,19}$/;
const BUILD_WORKFLOW = "e2e-test-app-build.yml";
const LANE_WORKFLOW = "e2e-test-ci.yml";
const FINGERPRINT_DIR = ".github/actions/compute-e2e-build-fingerprint";

export function isTarget(name: string): name is Target {
    return (TARGETS as readonly string[]).includes(name);
}

/** The builds the lanes need, each with the lanes it serves, in build order. */
export function buildsFor(lanes: string): { target: Target; lanes: Lane[] }[] {
    const chosen = lanes.split(",").filter((lane): lane is Lane => (LANES as readonly string[]).includes(lane));
    return TARGETS.map((target) => ({ target, lanes: chosen.filter((lane) => LANE_TARGET[lane] === target) })).filter(
        (build) => build.lanes.length > 0,
    );
}

/**
 * compute-e2e-build-fingerprint's hash: sha256 of "cache-version=<v>\n<git ls-tree -r output>\n". Bash's command
 * substitution drops the tree's trailing newlines before printf adds one.
 */
export function fingerprintOf(cacheVersion: string, tree: string): string {
    return createHash("sha256")
        .update(`cache-version=${cacheVersion}\n${tree.replace(/\n+$/, "")}\n`)
        .digest("hex");
}

/** CACHE_VERSION from the fingerprint action's action.yml. */
export function cacheVersionOf(actionYml: string): string | undefined {
    return actionYml.match(/^\s*CACHE_VERSION:\s*'([A-Za-z0-9._-]{1,32})'\s*$/m)?.[1];
}

/** paths.js's fingerprintPathsForPlatform, over the commit's paths.json read as data. */
export function pathsFor(pathsJson: string, target: Target): string[] {
    const doc = JSON.parse(pathsJson) as {
        fingerprintShared?: unknown;
        fingerprintByPlatform?: Record<string, unknown>;
    };
    const shared = doc.fingerprintShared;
    const extra = doc.fingerprintByPlatform?.[target];
    const list = (value: unknown): string[] => {
        if (!Array.isArray(value) || !value.every((p) => typeof p === "string" && p !== "" && !p.includes("\n")))
            throw new Error(`paths.json has no usable fingerprint paths for ${target}`);
        return value as string[];
    };
    return [...list(shared), ...list(extra)];
}

/** git, run on a blobless fetch of one commit: no checkout, so nothing from the commit is executed or read as code. */
export interface Git {
    lsTrees(repo: string, sha: string, pathSets: string[][]): Promise<string[]>;
}

const run = promisify(execFile);

export function systemGit(): Git {
    return {
        async lsTrees(repo, sha, pathSets) {
            const dir = await mkdtemp(join(tmpdir(), "e2e-fingerprint-"));
            const env = {
                ...process.env,
                GIT_TERMINAL_PROMPT: "0",
                GIT_CONFIG_NOSYSTEM: "1",
                GIT_CONFIG_GLOBAL: "/dev/null",
            };
            const git = (args: string[]) => run("git", ["-C", dir, ...args], { env, maxBuffer: 256 * 1024 * 1024 });
            try {
                await git(["init", "-q"]);
                await git(["remote", "add", "origin", `https://github.com/${repo}.git`]);
                await git(["fetch", "-q", "--no-tags", "--depth=1", "--filter=blob:none", "origin", sha]);
                const trees: string[] = [];
                for (const paths of pathSets) trees.push((await git(["ls-tree", "-r", sha, "--", ...paths])).stdout);
                return trees;
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        },
    };
}

/**
 * The fingerprint e2e-test-build.yml computes for each target, from the commit's own paths.json and CACHE_VERSION,
 * as it does for a same-repo commit. A target whose ls-tree is empty has none, as the action's nocache fallback.
 */
export async function fingerprintsFor(
    gh: Gh,
    git: Git,
    repo: string,
    sha: string,
    targets: Target[],
): Promise<Partial<Record<Target, string>>> {
    const file = (name: string) => gh.text(`/repos/${repoPath(repo)}/contents/${FINGERPRINT_DIR}/${name}?ref=${sha}`);
    const [pathsJson, actionYml] = await Promise.all([file("paths.json"), file("action.yml")]);
    const version = cacheVersionOf(actionYml);
    if (!version) throw new Error(`no CACHE_VERSION in ${FINGERPRINT_DIR}/action.yml at ${sha}`);
    const trees = await git.lsTrees(
        repo,
        sha,
        targets.map((target) => pathsFor(pathsJson, target)),
    );
    const out: Partial<Record<Target, string>> = {};
    targets.forEach((target, i) => {
        if (trees[i].trim()) out[target] = fingerprintOf(version, trees[i]);
    });
    return out;
}

/**
 * What the dispatcher's lookup of one build found. hit: the shared cache has it (scope is where). miss: it does not.
 * failed: the lookup could not be made, which is a miss for the build and said so in its status. none: there was
 * nothing to look up, as for a fork or a build with no fingerprint.
 */
export type Lookup =
    | { state: "hit"; fingerprint: string; scope: string }
    | { state: "miss" | "failed"; fingerprint: string }
    | { state: "none" };

/** The scope of a cached build, as the shared build cache names it. */
export const CACHE_SCOPE = /^(?:main|pr-[1-9][0-9]{0,6}|branch-[A-Za-z0-9._-]{1,60})$/;

/** The job of e2e-test-dispatch.yml that looks the target's build up in the shared cache. */
export const lookupJob = (target: Target) => `lookup-${BUILD_NAME_OF[target]}`;

interface NeedsJob {
    result?: string;
    outputs?: Record<string, string | undefined>;
}

/**
 * Each needed build's lookup, from the dispatcher's `needs` context: the gate's fingerprints and each lookup job's
 * result and outputs. Only a lookup that succeeded and returned a key of this build's fingerprint is a hit; one that
 * failed in any way is "failed", never an error.
 */
export function lookupsFrom(needsJson: string): Partial<Record<Target, Lookup>> {
    let needs: Record<string, NeedsJob | undefined>;
    try {
        needs = JSON.parse(needsJson || "{}") as Record<string, NeedsJob | undefined>;
    } catch {
        return {};
    }
    const out: Partial<Record<Target, Lookup>> = {};
    for (const target of TARGETS) {
        const fingerprint = needs.gate?.outputs?.[`fingerprint-${target}`] ?? "";
        const job = needs[lookupJob(target)];
        if (!FINGERPRINT.test(fingerprint) || !job || job.result === "skipped") {
            out[target] = { state: "none" };
            continue;
        }
        const o = job.outputs ?? {};
        if (job.result !== "success" || o.outcome !== "success") {
            out[target] = { state: "failed", fingerprint };
        } else if (o.hit !== "true") {
            out[target] = { state: "miss", fingerprint };
        } else {
            const scope = o.scope ?? "";
            const found = (o.key ?? "").endsWith(`/${BUILD_NAME_OF[target]}/${fingerprint}.tar.gz`);
            out[target] =
                CACHE_SCOPE.test(scope) && found
                    ? { state: "hit", fingerprint, scope }
                    : { state: "failed", fingerprint };
        }
    }
    return out;
}

/**
 * The dispatcher's fingerprint step: each needed build's fingerprint, as e2e-test-build.yml computes it, for the jobs
 * that look the builds up in the shared cache (which hold the only credentials, and are in e2e-test-dispatch.yml). A
 * fork's build never reads the cache, so it gets none. Any failure gives none: every build runs.
 */
export async function fingerprints(env: Env, gh: Gh, io: Io, git: Git = systemGit()): Promise<void> {
    const repo = envValue(env, "REPO");
    const sha = envValue(env, "SHA");
    const pr = envValue(env, "PR");
    const ref = envValue(env, "REF");
    const found: Partial<Record<Target, string>> = {};
    const done = (why: string) => {
        io.log(why);
        io.output("fingerprints", JSON.stringify(found));
        for (const target of TARGETS) io.output(`fingerprint-${target}`, found[target] ?? "");
    };
    if (envValue(env, "FORK") === "true") return done("a fork's build does not use the cache");
    if (!SHA.test(sha) || !REPO_NAME.test(repo) || (pr && !PR_NUMBER.test(pr)) || (!pr && !TRUSTED.test(ref)))
        return done("no usable commit, pull request or ref for the fingerprints; every build runs");
    const targets = buildsFor(envValue(env, "LANES")).map((build) => build.target);
    let computed: Partial<Record<Target, string>>;
    try {
        computed = await fingerprintsFor(gh, git, repo, sha, targets);
    } catch (e) {
        return done(`the fingerprints could not be computed, so every build runs: ${(e as Error).message}`);
    }
    const lines: string[] = [];
    for (const target of targets) {
        const fingerprint = computed[target];
        if (fingerprint) found[target] = fingerprint;
        lines.push(
            `- ${BUILD_NAME_OF[target]}: ${fingerprint ? `\`${fingerprint.slice(0, 12)}\`` : "no fingerprint, builds"}`,
        );
    }
    io.summary(`### Build fingerprints\n\n${lines.join("\n")}\n`);
    done(`fingerprints: ${Object.keys(found).join(", ") || "none"}`);
}

/** The fingerprint of one target at a commit, for a lane run to check the build it was handed. */
export async function fingerprint(env: Env, gh: Gh, io: Io, git: Git = systemGit()): Promise<void> {
    const repo = envValue(env, "REPO");
    const sha = envValue(env, "SHA");
    const target = envValue(env, "TARGET");
    if (!SHA.test(sha) || !REPO_NAME.test(repo) || !isTarget(target))
        refuse(io, "fingerprint needs a commit, repository and target");
    const fingerprints = await fingerprintsFor(gh, git, repo, sha, [target]);
    io.output("fingerprint", fingerprints[target] ?? "");
    io.log(`${target} at ${sha}: ${fingerprints[target] ?? "no fingerprint"}`);
}

interface Common {
    repo: string;
    ref: string;
    sha: string;
    pr: string;
    account: string;
    channel: string;
    server: string;
    image: string;
}

/** The inputs both dispatched workflows share. */
function laneInputs(c: Common, lanes: string): Record<string, string> {
    const inputs: Record<string, string> = {
        commit_sha: c.sha,
        lanes,
        e2e_test_stack_account: c.account,
        e2e_test_stack_channel: c.channel,
        e2e_test_stack_server: c.server,
    };
    if (c.pr) inputs.pr_number = c.pr;
    if (c.image) inputs.e2e_test_stack_server_image = c.image;
    return inputs;
}

/** A status link a later writer can attribute: the run and attempt, even on a job URL. */
export function ownedStatusUrl(url: string, runId: string, attempt: string): string {
    const parsed = new URL(url);
    parsed.searchParams.set("status_run_id", runId);
    parsed.searchParams.set("status_run_attempt", attempt);
    return parsed.href;
}

async function postStatus(gh: Gh, c: Common, context: string, state: string, description: string, url: string) {
    await gh.post(`/repos/${repoPath(c.repo)}/statuses/${c.sha}`, {
        state,
        context,
        description: description.slice(0, 140),
        target_url: url,
    });
}

/** postStatus, logging a failure instead of throwing, so one failed write never blocks an independent one. */
async function tryPostStatus(
    gh: Gh,
    c: Common,
    context: string,
    state: string,
    description: string,
    url: string,
    io: Io,
): Promise<void> {
    try {
        await postStatus(gh, c, context, state, description, url);
    } catch (e) {
        io.error(`${context}: could not post ${state}: ${messageOf(e)}`);
    }
}

const laneDescription = (lane: Lane, text: string) => `Mobile E2E on e2e-test-stack (${laneLabel(lane)}): ${text}`;
const OVERRIDE_MARKER = "e2e overridden";
/** A dispatch that threw outside GitHubError may already have been accepted, so it is never sent again. */
const DISPATCH_SILENT = "dispatch got no response, not retried";

/**
 * A non-success lane status while E2E/Override is set. Same rule as
 * laneStatusUnderOverride in detox/utils/resolve-e2e-policy.js: success with the
 * marker, so a later build failure cannot replace the waiver, and removing the
 * label can still find it. A passing status is unchanged.
 */
export function laneStatusUnderOverride(
    state: string,
    description: string,
    override: boolean,
): { state: string; description: string } {
    if (!override || state === "success") return { state, description };
    const suffix = ` - ${OVERRIDE_MARKER}`;
    const base = description.slice(0, Math.max(0, 140 - suffix.length));
    return { state: "success", description: `${base}${suffix}`.slice(0, 140) };
}

/** True when the pull request currently carries E2E/Override. An unreadable response fails closed. */
async function hasE2EOverride(gh: Gh, c: Common, io: Io): Promise<boolean> {
    if (!c.pr || !PR_NUMBER.test(c.pr)) return false;
    try {
        const labels = (await gh.pages(`/repos/${repoPath(c.repo)}/issues/${c.pr}/labels?per_page=100`)) as {
            name?: string;
        }[];
        if (!Array.isArray(labels)) throw new TypeError("labels response was not a list");
        return labels.some((label) => label?.name === "E2E/Override");
    } catch {
        io.log(`could not read labels for PR #${c.pr}; posting the real lane result`);
        return false;
    }
}

/** The Test System IO report for a lane check. Build checks keep the Actions URL they are given. */
function laneStatusUrl(env: Env, c: Common, lane: Lane): string {
    return laneReportURL({
        useStaging: envValue(env, "USE_STAGING_TEST_SYSTEM_IO") === "true",
        repository: c.repo,
        commitSha: c.sha,
        runId: envValue(env, "RUN_ID"),
        runAttempt: envValue(env, "RUN_ATTEMPT") || "1",
        lane,
        refName: c.ref,
        prNumber: c.pr,
    });
}

/**
 * Why the pull request no longer stands for the commit (closed, or its head moved), or undefined while it is open with
 * the commit as its head.
 */
async function pullMoved(gh: Gh, c: Common): Promise<string | undefined> {
    let pull: Pull | undefined;
    try {
        pull = (await gh.json(`/repos/${repoPath(c.repo)}/pulls/${c.pr}`)) as Pull;
    } catch (e) {
        if (!(e instanceof GitHubError)) throw e;
    }
    if (!pull) return "could not be read";
    if (pull.state !== "open") return `is ${pull.state}`;
    if (pull.head?.sha !== c.sha) return `moved to ${pull.head?.sha?.slice(0, 7)}`;
    return undefined;
}

/**
 * The run-name both workflows set, which the dispatcher reads to find a pull request's older runs. A hand-dispatched
 * run keeps commit_sha as typed, so the SHA is matched case-insensitively and lowercased before comparing it with c.sha.
 */
const RUN_TITLE = /· PR #([1-9][0-9]{0,6}) · ([0-9a-f]{40})(?: ·|$)/i;

/**
 * Cancels the pull request's queued or running build and lane runs for any other commit. The pull request is read again
 * before each cancel, and once its head is not this commit nothing more is cancelled: a run for the new head is never a
 * stale one. Returns why the pull request moved, if it did.
 */
export async function cancelStale(gh: Gh, c: Common, io: Io): Promise<string | undefined> {
    const { repo, pr, sha } = c;
    for (const workflow of [BUILD_WORKFLOW, LANE_WORKFLOW]) {
        for (const status of ["queued", "in_progress"]) {
            let runs: { id?: number; display_title?: string }[];
            try {
                const body = (await gh.json(
                    `/repos/${repoPath(repo)}/actions/workflows/${workflow}/runs?event=workflow_dispatch&status=${status}&per_page=100`,
                )) as { workflow_runs?: { id?: number; display_title?: string }[] };
                runs = body.workflow_runs ?? [];
            } catch (e) {
                if (!(e instanceof GitHubError)) throw e;
                io.log(`could not list ${status} ${workflow} runs: ${e.message}`);
                continue;
            }
            for (const r of runs) {
                const match = (r.display_title ?? "").match(RUN_TITLE);
                if (!match || match[1] !== pr || match[2].toLowerCase() === sha || r.id == null) continue;
                const moved = await pullMoved(gh, c);
                if (moved) {
                    io.log(`stopped cancelling: pull request ${pr} ${moved}`);
                    return moved;
                }
                try {
                    await gh.post(`/repos/${repoPath(repo)}/actions/runs/${r.id}/cancel`, {});
                    io.log(`cancelled ${workflow} run ${r.id} for ${match[2]}, superseded by ${sha}`);
                } catch (e) {
                    if (!(e instanceof GitHubError)) throw e;
                    io.log(`could not cancel ${workflow} run ${r.id}: ${e.message}`);
                }
            }
        }
    }
    return undefined;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The dispatcher's start when builds are dispatched on their own. A cached build, found by the lookup jobs, is reported and its lanes
 * start at once with the fingerprint; any other build is dispatched, and its finalize job starts the lanes.
 */
export async function startBuilds(env: Env, gh: Gh, io: Io, c: Common, lanes: string): Promise<void> {
    const url = envValue(env, "URL");
    const lookups = lookupsFrom(envValue(env, "NEEDS"));
    if (c.pr) {
        // decide checked the head, but the cache step ran since: a newer commit's runs must not be cancelled.
        const moved = (await pullMoved(gh, c)) ?? (await cancelStale(gh, c, io));
        if (moved) {
            io.notice(`not starting builds or lanes for ${c.sha}: pull request ${c.pr} ${moved}`);
            return;
        }
    }
    const failed: string[] = [];
    // Every status write is tried on its own: one GitHub refuses must not keep the other builds from starting.
    const write = async (context: string, state: string, description: string) => {
        const lane = LANES.find((name) => laneContext(name) === context);
        const target = lane ? laneStatusUrl(env, c, lane) : url;
        try {
            await postStatus(gh, c, context, state, description, target);
        } catch (e) {
            io.error(`${context}: could not post ${state}: ${messageOf(e)}`);
            failed.push(`${context} (${state} status)`);
        }
    };
    // A failed dispatch leaves no run to settle its statuses: they are settled here, and the other builds still start.
    // A dispatch that got no response may have been accepted, so it is reported, never sent again.
    const dispatchOrSettle = async (target: Target, buildLanes: Lane[], workflow: string, inputs: object) => {
        const context = BUILD_CONTEXT[target];
        try {
            await gh.post(`/repos/${repoPath(c.repo)}/actions/workflows/${workflow}/dispatches`, {
                ref: c.ref,
                inputs,
            });
            return true;
        } catch (e) {
            const why = e instanceof GitHubError ? "could not be dispatched" : DISPATCH_SILENT;
            io.error(`${context}: ${workflow} ${why}: ${messageOf(e)}`);
            failed.push(context);
            await write(context, "error", `${BUILD_NAME[target]}: ${workflow} ${why}`);
            // The build stays a real error. Each lane re-reads E2E/Override immediately
            // before its own write, and this job shares e2e-status-write-<sha> with the
            // label manager, so a removal cannot land between the read and the post.
            for (const lane of buildLanes) {
                const override = await hasE2EOverride(gh, c, io);
                const adjusted = laneStatusUnderOverride(
                    "error",
                    laneDescription(lane, `not run: ${workflow} ${why}`),
                    override,
                );
                await write(laneContext(lane), adjusted.state, adjusted.description);
            }
            return false;
        }
    };
    for (const build of buildsFor(lanes)) {
        const subset = build.lanes.join(",");
        const lookup = lookups[build.target] ?? { state: "none" };
        const context = BUILD_CONTEXT[build.target];
        if (lookup.state === "hit") {
            const hit = lookup;
            // Pending until the lane run's restore-build has the artifact uploaded; its restore-status posts the result.
            await write(
                context,
                "pending",
                `${BUILD_NAME[build.target]}: restoring from cache (${hit.scope}, ${hit.fingerprint.slice(0, 12)})`,
            );
            if (
                await dispatchOrSettle(build.target, build.lanes, LANE_WORKFLOW, {
                    ...laneInputs(c, subset),
                    build_fingerprint: hit.fingerprint,
                })
            )
                io.log(`${context}: cached; dispatched E2E Tests for ${subset}`);
            continue;
        }
        // Said in the status, so a lookup that could not be made is never mistaken for a miss.
        const why = { miss: ", not in the build cache", failed: ", build cache lookup failed", none: "" }[lookup.state];
        await write(context, "pending", `${BUILD_NAME[build.target]}: queued${why}`);
        // The build stays pending. Each lane re-reads E2E/Override immediately before
        // its write, so a waiver stays success instead of becoming pending. This job
        // shares e2e-status-write-<sha> with the label manager.
        for (const lane of build.lanes) {
            const override = await hasE2EOverride(gh, c, io);
            const adjusted = laneStatusUnderOverride(
                "pending",
                laneDescription(lane, `waiting for ${context}`),
                override,
            );
            await write(laneContext(lane), adjusted.state, adjusted.description);
        }
        if (
            await dispatchOrSettle(build.target, build.lanes, BUILD_WORKFLOW, {
                ...laneInputs(c, subset),
                target: build.target,
            })
        )
            io.log(`${context}: dispatched E2E Tests - App Build for ${subset}`);
    }
    if (failed.length > 0) {
        io.error(`not every build started or was reported: ${failed.join(", ")}`);
        throw new Halt(1);
    }
}

/**
 * Checks a build run's inputs, as e2e-test-setup.yml checks a lane run's, and posts its pending status. A fork pull
 * request must be open with this commit as its head; a same-repo one must contain the commit; without one the commit
 * must be on the ref.
 */
export async function buildStart(env: Env, gh: Gh, io: Io): Promise<void> {
    const repo = envValue(env, "REPO");
    const ref = envValue(env, "REF");
    const sha = envValue(env, "SHA").toLowerCase();
    const pr = envValue(env, "PR");
    const target = envValue(env, "TARGET");
    const lanes = envValue(env, "LANES").replace(/\s/g, "");
    if (!REPO_NAME.test(repo)) refuse(io, "no repository");
    if (!TRUSTED.test(ref))
        refuse(io, `E2E Tests - App Build runs only from main or a release-<major>.<minor> branch, not ${ref}`);
    if (!SHA.test(sha)) refuse(io, "commit_sha must be a full 40-character commit SHA");
    if (pr && !PR_NUMBER.test(pr)) refuse(io, "pr_number must be a pull request number, or empty");
    if (!isTarget(target)) refuse(io, "target must be ios, android-detox or android-maestro");
    if (!lanes || firstBadLane(lanes) !== undefined) refuse(io, "lanes must name lanes");
    const builds = buildsFor(lanes);
    if (builds.length !== 1 || builds[0].target !== target)
        refuse(io, `lanes ${lanes} are not all served by the ${target} build`);

    let fork = false;
    if (pr) {
        let pull: Pull;
        let commits: { sha?: string }[];
        try {
            [pull, commits] = await Promise.all([
                gh.json(`/repos/${repoPath(repo)}/pulls/${pr}`) as Promise<Pull>,
                gh.pages(`/repos/${repoPath(repo)}/pulls/${pr}/commits?per_page=100`) as Promise<{ sha?: string }[]>,
            ]);
        } catch (e) {
            if (!(e instanceof GitHubError)) throw e;
            refuse(io, `pull request ${pr} could not be read`);
        }
        if (!commits.some((commit) => commit.sha === sha))
            refuse(io, `commit ${sha} is not a commit of pull request ${pr}`);
        fork = (pull.head?.repo?.full_name ?? "") !== repo;
        if (fork) {
            if (!TRUSTED.test(pull.base?.ref ?? "")) refuse(io, `fork pull request ${pr} targets ${pull.base?.ref}`);
            if (pull.state !== "open") refuse(io, `fork pull request ${pr} is ${pull.state}`);
            if (pull.head?.sha !== sha) refuse(io, `fork pull request ${pr} head is ${pull.head?.sha}, not ${sha}`);
            if (lanes.split(",").some((lane) => lane.startsWith("maestro-")))
                refuse(io, `fork pull request ${pr}: the Maestro lanes do not run a fork pull request`);
        }
    } else {
        let status = "";
        try {
            const body = (await gh.json(
                `/repos/${repoPath(repo)}/compare/${sha}...${envValue(env, "RUN_SHA")}?per_page=1`,
            )) as { status?: string };
            status = body.status ?? "";
        } catch (e) {
            if (!(e instanceof GitHubError)) throw e;
        }
        if (status !== "ahead" && status !== "identical")
            refuse(io, `commit ${sha} is not on ${ref}; set pr_number for a pull request's commit`);
    }
    const c = { repo, ref, sha, pr, account: "", channel: "", server: "", image: "" };
    await tryPostStatus(
        gh,
        c,
        BUILD_CONTEXT[target],
        "pending",
        `${BUILD_NAME[target]}: building`,
        envValue(env, "URL"),
        io,
    );
    io.output("fork", String(fork));
    io.output("commit-sha", sha);
    io.log(`${BUILD_CONTEXT[target]}: pending; fork ${fork}`);
}

interface Job {
    name?: string;
    html_url?: string;
    conclusion?: string | null;
    created_at?: string;
    started_at?: string | null;
    completed_at?: string | null;
    steps?: { name?: string; conclusion?: string | null }[];
}

const minutes = (seconds: number) => (seconds < 60 ? `${Math.max(seconds, 0)}s` : `${Math.round(seconds / 60)}m`);
const seconds = (from?: string | null, to?: string | null) =>
    from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000)) : undefined;

/** " (scope, fingerprint start)" of a cached build, whatever of it is known. */
const restoredHint = (scope: string, fp: string) => {
    const hint = [CACHE_SCOPE.test(scope) ? scope : "", fp.slice(0, 12)].filter(Boolean).join(", ");
    return hint ? ` (${hint})` : "";
};

/**
 * Why the toolkit's save mode wrote nothing on purpose: the text before the first colon of its reason, as it is
 * `exists`, `fork`, `no-scope: <why>` or `manifest: <why>`. Any other reason is an error text from the action (role,
 * S3, the archive), which is a failed save, not a skipped one.
 */
const SAVE_REASONS: Record<string, string> = {
    fork: "fork",
    "no-scope": "no cache scope for this commit",
    manifest: "files do not match the manifest",
};

/**
 * What became of the built files in the shared cache, for the build's status: saved, already cached or why not. It
 * says where (scope and the fingerprint's start) and never anything else of the key. A save is attempted only for a
 * successful build of a same-repository commit on a trusted ref, so the ref and fork are told apart first. undefined
 * when the run made no such report (an inline build, or a restore).
 */
export function saveText(env: Env, fingerprint: string): string | undefined {
    const stage = envValue(env, "SAVE_STAGE");
    const save = envValue(env, "SAVE_RESULT");
    if (!stage && !save) return undefined;
    if (envValue(env, "FORK") === "true") return "cache save skipped: fork";
    if (!TRUSTED.test(envValue(env, "REF"))) return "cache save skipped: untrusted ref";
    if (stage !== "success") return "cache save skipped: the build's files could not be staged";
    if (save !== "success" || envValue(env, "SAVE_OUTCOME") !== "success") return "cache save failed";
    const scope = envValue(env, "SAVE_SCOPE");
    const hint = [CACHE_SCOPE.test(scope) ? scope : "", fingerprint.slice(0, 12)].filter(Boolean).join(", ");
    if (envValue(env, "SAVED") === "true") return `saved to cache (${hint})`;
    const reason = envValue(env, "SAVE_REASON");
    if (reason === "exists") return `already cached (${hint})`;
    const skipped = SAVE_REASONS[reason.split(":")[0]];
    return skipped ? `cache save skipped: ${skipped}` : "cache save failed";
}

/** The build's own commit status description, at most 140 characters. */
export function buildDescription(
    target: Target,
    result: string,
    info: { duration?: number; cacheHit: boolean; step?: string; save?: string },
): string {
    const took = info.duration == null ? "" : ` in ${minutes(info.duration)}`;
    const after = info.duration == null ? "" : ` after ${minutes(info.duration)}`;
    const text =
        result === "success"
            ? info.cacheHit
                ? `restored from cache${took}`
                : `built${took}${info.save ? `, ${info.save}` : " (cache miss)"}`
            : result === "failure"
              ? `failed${info.step ? ` at ${info.step}` : ""}${after}`
              : result === "cancelled"
                ? "cancelled"
                : "did not run";
    return `${BUILD_NAME[target]}: ${text}`.slice(0, 140);
}

/**
 * After a build: posts the build's e2e-test/*-build status and writes its manifest. In a build run (mode dispatch) it
 * then starts the lanes on success, or marks them not run. Inline, in a lane run, the lanes follow on their own. A
 * successful restore posts success too; only a failed restore leaves the status to restore-fallback, which knows
 * whether a build was started instead.
 */
export async function finalize(env: Env, gh: Gh, io: Io): Promise<void> {
    const mode = envValue(env, "MODE");
    const target = envValue(env, "TARGET");
    const runId = envValue(env, "RUN_ID");
    const attempt = envValue(env, "RUN_ATTEMPT") || "1";
    const result = envValue(env, "RESULT");
    const prefix = envValue(env, "JOB_PREFIX");
    const lanes = envValue(env, "LANES").replace(/\s/g, "");
    const c: Common = {
        repo: envValue(env, "REPO"),
        ref: envValue(env, "REF"),
        sha: envValue(env, "SHA").toLowerCase(),
        pr: envValue(env, "PR"),
        account: envValue(env, "ACCOUNT"),
        channel: envValue(env, "CHANNEL"),
        server: envValue(env, "SERVER"),
        image: envValue(env, "IMAGE"),
    };
    if (mode !== "dispatch" && mode !== "inline" && mode !== "restore") refuse(io, `unknown mode ${mode}`);
    if (!isTarget(target)) refuse(io, `unknown target ${target}`);
    if (!SHA.test(c.sha) || !REPO_NAME.test(c.repo) || !RUN_ID.test(runId))
        refuse(io, "finalize needs a commit, repository and run");
    if (c.pr && !PR_NUMBER.test(c.pr)) refuse(io, `refusing pull request ${c.pr}`);
    const raw = envValue(env, "FINGERPRINT");
    const fp = FINGERPRINT.test(raw) ? raw : "";
    const cacheHit = envValue(env, "CACHE_HIT") === "true";
    const plainRunUrl = `${envValue(env, "SERVER_URL") || "https://github.com"}/${c.repo}/actions/runs/${runId}`;
    const runUrl = ownedStatusUrl(plainRunUrl, runId, attempt);

    let job: Job | undefined;
    let failed: Job | undefined;
    if (mode !== "restore") {
        try {
            const body = (await gh.json(
                `/repos/${repoPath(c.repo)}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
            )) as { jobs?: Job[] };
            const jobs = body.jobs ?? [];
            const named = (name: string) =>
                jobs.find((j) => j.name === `${prefix} / ${name}` || (!prefix && j.name === name));
            job = named(BUILD_JOB[target]);
            failed = [job, named(FINGERPRINT_JOB)].find((j) => j?.conclusion === "failure");
        } catch (e) {
            // A diagnostic read only: missing metadata (no duration, no failed step) must not block the lane
            // handoff, so any failure here, GitHubError or not, is treated as a miss, falling back to the run URL.
            io.log(`could not read the run's jobs: ${messageOf(e)}`);
        }
    }
    const duration = seconds(job?.started_at, job?.completed_at);
    const queue = seconds(job?.created_at, job?.started_at);
    const step = failed?.steps?.find((s) => s.conclusion === "failure")?.name;
    const jobUrl = ownedStatusUrl((failed ?? job)?.html_url || plainRunUrl, runId, attempt);
    const context = BUILD_CONTEXT[target];

    const manifestPath = envValue(env, "MANIFEST");
    if (manifestPath) {
        const manifest = {
            schema: 1,
            repository: c.repo,
            workflow: envValue(env, "WORKFLOW_REF").replace(/@.*$/, ""),
            run_id: Number(runId),
            run_attempt: Number(attempt),
            mode,
            target,
            artifact: artifactName(target, runId),
            commit_sha: c.sha,
            pr_number: c.pr ? Number(c.pr) : null,
            ref: c.ref,
            fork: envValue(env, "FORK") === "true",
            result,
            fingerprint: fp || null,
            cache_hit: cacheHit,
            cache_scope: envValue(env, "CACHE_SCOPE") || null,
            build_job_url: job?.html_url ?? null,
            duration_seconds: duration ?? null,
            queue_seconds: queue ?? null,
            failed_step: step ?? null,
        };
        await mkdir(dirname(manifestPath), { recursive: true });
        await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }

    const rows = [
        `### ${context}`,
        "",
        "| | |",
        "|---|---|",
        `| Result | ${result}${step ? ` at ${step}` : ""} |`,
        `| Commit | \`${c.sha}\`${c.pr ? ` of PR #${c.pr}` : ""} |`,
        `| Fingerprint | ${fp ? `\`${fp}\`` : "none"} |`,
        `| Cache | ${cacheHit ? `hit${envValue(env, "CACHE_SCOPE") ? ` (${envValue(env, "CACHE_SCOPE")})` : ""}` : "miss"}${mode === "dispatch" && result === "success" ? `, ${saveText(env, fp) ?? "not saved"}` : ""} |`,
        `| Build job | ${duration == null ? "n/a" : minutes(duration)}, queued ${queue == null ? "n/a" : minutes(queue)} |`,
    ];
    io.summary(`${rows.join("\n")}\n`);
    if (mode === "restore") {
        // A failed restore is settled by restore-fallback, which knows whether a build was started instead.
        if (result !== "success") return;
        await postStatus(
            gh,
            c,
            context,
            "success",
            `${BUILD_NAME[target]}: restored from cache${restoredHint(envValue(env, "CACHE_SCOPE"), fp)}`,
            runUrl,
        );
        io.log(`${context}: success`);
        return;
    }

    const state = result === "success" ? "success" : result === "failure" ? "failure" : "error";
    const save = result === "success" && mode === "dispatch" ? saveText(env, fp) : undefined;
    try {
        await postStatus(
            gh,
            c,
            context,
            state,
            buildDescription(target, result, { duration, cacheHit, step, save }),
            jobUrl,
        );
        io.log(`${context}: ${state}`);
    } catch (e) {
        // A reporting failure must not block the lane handoff: buildSource only needs this run to have succeeded.
        io.error(`${context}: could not post ${state}: ${messageOf(e)}`);
    }
    if (mode === "inline") return;

    const chosen = lanes.split(",").filter(isLane);
    if (firstBadLane(lanes) !== undefined || buildsFor(lanes).some((build) => build.target !== target))
        refuse(io, `lanes ${lanes} are not all served by the ${target} build`);
    const notRun = async (text: string) => {
        // Read the label immediately before each lane, not at the start of finalize.
        // A waiver applied or removed while the build ran must be the one this write
        // uses. The build's own status above is left as the real result. The caller
        // holds e2e-status-write-<sha> with the label manager for the whole job.
        for (const lane of chosen) {
            const override = await hasE2EOverride(gh, c, io);
            const adjusted = laneStatusUnderOverride("error", laneDescription(lane, text), override);
            await tryPostStatus(
                gh,
                c,
                laneContext(lane),
                adjusted.state,
                adjusted.description,
                laneStatusUrl(env, c, lane),
                io,
            );
        }
    };
    if (result !== "success") {
        await notRun(
            `not run: ${context} ${result === "failure" ? "failed" : result === "cancelled" ? "was cancelled" : "did not run"}`,
        );
        return;
    }
    if (c.pr) {
        const why = await pullMoved(gh, c);
        if (why) {
            await notRun(`not run: PR #${c.pr} ${why}`);
            io.log(`not dispatching lanes: pull request ${c.pr} ${why}`);
            return;
        }
    }
    if (!TRUSTED.test(c.ref)) refuse(io, `refusing to dispatch onto ${c.ref}`);
    if (c.account !== "prod" && c.account !== "dev") refuse(io, `refusing account ${c.account}`);
    if (c.channel !== "v1" && c.channel !== "edge") refuse(io, `refusing channel ${c.channel}`);
    if (c.server !== "master" && c.server !== "latest" && c.server !== "esr") refuse(io, `refusing server ${c.server}`);
    if (c.image && !SERVER_IMAGE.test(c.image)) refuse(io, "refusing server image");
    try {
        await gh.post(`/repos/${repoPath(c.repo)}/actions/workflows/${LANE_WORKFLOW}/dispatches`, {
            ref: c.ref,
            inputs: { ...laneInputs(c, lanes), build_run_id: runId },
        });
    } catch (e) {
        // The build stays success: only the handoff failed. Never retried, win or lose: a non-GitHubError dispatch may
        // already have been accepted.
        const why = e instanceof GitHubError ? "could not be dispatched" : DISPATCH_SILENT;
        await notRun(`not run: ${LANE_WORKFLOW} ${why}`);
        refuse(io, `${LANE_WORKFLOW} ${why} for ${lanes} with build run ${runId}: ${messageOf(e)}`);
    }
    io.log(`dispatched E2E Tests for ${lanes} with build run ${runId}`);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const READ_GRACE_MS = 5000;

interface Run {
    path?: string;
    status?: string;
    conclusion?: string | null;
    display_title?: string;
    repository?: { full_name?: string };
}

/**
 * Where a lane run's app comes from, for e2e-test-setup.yml: inline (this run builds it), run (BUILD_RUN_ID, an
 * E2E Tests - App Build run of this commit for the lanes' one build) or cache (BUILD_FINGERPRINT, which restore-build
 * checks). A build run's finalize starts the lanes before its own run completes, so a matching run still in progress
 * is waited for, up to WAIT_SECONDS; it must then have succeeded.
 */
export async function buildSource(
    env: Env,
    gh: Gh,
    io: Io,
    wait: (ms: number) => Promise<void> = sleep,
    now: () => number = () => performance.now(),
): Promise<void> {
    const repo = envValue(env, "REPO");
    const sha = envValue(env, "SHA").toLowerCase();
    const pr = envValue(env, "PR");
    const ref = envValue(env, "REF");
    const runId = envValue(env, "BUILD_RUN_ID");
    const fp = envValue(env, "BUILD_FINGERPRINT");
    const waitSeconds = Number(envValue(env, "WAIT_SECONDS") || "900");
    const pollSeconds = Number(envValue(env, "POLL_SECONDS") || "15");
    let lanes: string[] = [];
    try {
        lanes = JSON.parse(envValue(env, "LANES") || "[]") as string[];
    } catch {
        refuse(io, "lanes must be a JSON array");
    }
    const builds = buildsFor(lanes.join(","));
    const outputs = (source: string, target: Target | "", artifactRunId: string) => {
        io.output("build-source", source);
        io.output("build-target", target);
        io.output("build-name", target ? BUILD_NAME_OF[target] : "");
        io.output("artifact-run-id", artifactRunId);
        for (const t of TARGETS)
            io.output(`build-${t}`, String(source === "inline" && builds.some((b) => b.target === t)));
    };

    if (!runId && !fp) return outputs("inline", "", envValue(env, "RUN_ID"));
    if (builds.length !== 1)
        refuse(
            io,
            `build_run_id and build_fingerprint need lanes that share one build; ${lanes.join(",")} need ${builds.map((b) => b.target).join(", ")}`,
        );
    const target = builds[0].target;
    if (fp) {
        if (envValue(env, "FORK") === "true") refuse(io, "a fork pull request never uses the build cache");
        return outputs("cache", target, envValue(env, "RUN_ID"));
    }
    if (!RUN_ID.test(runId)) refuse(io, `build_run_id ${runId} is not a run id`);
    if (!SHA.test(sha) || !REPO_NAME.test(repo)) refuse(io, "build-source needs a commit and repository");

    // The run-name keeps commit_sha as it was typed; build-start lowercased it, so compare it the same way.
    const prefix = `E2E Tests - App Build · ${target} · ${pr ? `PR #${pr}` : ref} · `;
    // A monotonic deadline that counts the requests too. A read started by then gets READ_GRACE_MS past it, never more,
    // and its answer counts only if it arrives within that.
    const deadline = now() + waitSeconds * 1000;
    const late = () =>
        refuse(io, `build run ${runId} did not complete within ${waitSeconds}s; dispatch the lanes again`);
    for (;;) {
        let run: Run;
        try {
            run = (await gh.json(`/repos/${repoPath(repo)}/actions/runs/${runId}`, {
                timeoutMs: Math.max(deadline - now(), 0) + READ_GRACE_MS,
            })) as Run;
        } catch (e) {
            if (now() >= deadline) late();
            if (!(e instanceof GitHubError)) throw e;
            refuse(io, `build run ${runId} could not be read: ${e.message}`);
        }
        const title = run.display_title ?? "";
        const problems: string[] = [];
        // The API may suffix path with "@<ref>" (e.g. a run from a workflow_dispatch of a non-default ref).
        const workflowPath = (run.path ?? "").split("@")[0];
        if (workflowPath !== `.github/workflows/${BUILD_WORKFLOW}`) problems.push(`it is a run of ${run.path}`);
        if ((run.repository?.full_name ?? "") !== repo) problems.push("it is not this repository's");
        if (!title.startsWith(prefix) || title.slice(prefix.length).toLowerCase() !== sha)
            problems.push(`it is "${title}", not "${prefix}${sha}"`);
        if (run.status === "completed" && run.conclusion !== "success")
            problems.push(`it is completed/${run.conclusion}`);
        if (problems.length > 0) refuse(io, `build run ${runId} cannot serve these lanes: ${problems.join("; ")}`);
        const remaining = deadline - now();
        if (remaining < -READ_GRACE_MS) late();
        if (run.status === "completed") return outputs("run", target, runId);
        if (remaining <= 0) late();
        const pause = Math.min(pollSeconds * 1000, remaining);
        io.log(`build run ${runId} is ${run.status}; waiting ${Math.ceil(pause / 1000)}s for it to complete`);
        await wait(pause);
    }
}

/**
 * In a lane run whose cached build could not be restored (the cached object expired or is gone, the lookup or download failed, or the fingerprint did not match):
 * starts E2E Tests - App Build for the build instead, whose finalize starts the lanes again with build_run_id, so a
 * cache-only route is never retried. The build and its lanes read pending until then. Nothing is started for a pull
 * request that has moved on, or when the dispatch is refused: the build gets an error, rebuilding is false, and
 * results marks the lanes not run.
 */
export async function restoreFallback(env: Env, gh: Gh, io: Io): Promise<void> {
    const target = envValue(env, "TARGET");
    const lanes = envValue(env, "LANES").replace(/\s/g, "");
    const url = envValue(env, "URL");
    const c: Common = {
        repo: envValue(env, "REPO"),
        ref: envValue(env, "REF"),
        sha: envValue(env, "SHA").toLowerCase(),
        pr: envValue(env, "PR"),
        account: envValue(env, "ACCOUNT"),
        channel: envValue(env, "CHANNEL"),
        server: envValue(env, "SERVER"),
        image: envValue(env, "IMAGE"),
    };
    io.output("rebuilding", "false");
    if (!isTarget(target)) refuse(io, `unknown target ${target}`);
    if (!SHA.test(c.sha) || !REPO_NAME.test(c.repo)) refuse(io, "restore-fallback needs a commit and repository");
    if (c.pr && !PR_NUMBER.test(c.pr)) refuse(io, `refusing pull request ${c.pr}`);
    if (!lanes || firstBadLane(lanes) !== undefined || buildsFor(lanes).some((build) => build.target !== target))
        refuse(io, `lanes ${lanes} are not all served by the ${target} build`);
    if (!TRUSTED.test(c.ref)) refuse(io, `refusing to dispatch onto ${c.ref}`);
    if (c.account !== "prod" && c.account !== "dev") refuse(io, `refusing account ${c.account}`);
    if (c.channel !== "v1" && c.channel !== "edge") refuse(io, `refusing channel ${c.channel}`);
    if (c.server !== "master" && c.server !== "latest" && c.server !== "esr") refuse(io, `refusing server ${c.server}`);
    if (c.image && !SERVER_IMAGE.test(c.image)) refuse(io, "refusing server image");

    const context = BUILD_CONTEXT[target];
    const name = BUILD_NAME[target];
    const why = c.pr ? await pullMoved(gh, c) : undefined;
    if (why) {
        await postStatus(
            gh,
            c,
            context,
            "error",
            `${name}: the cached build could not be restored; PR #${c.pr} ${why}`,
            url,
        );
        io.log(`not rebuilding: pull request ${c.pr} ${why}`);
        return;
    }
    // Progress writes only: a failed one must not keep the replacement build from being dispatched below.
    await tryPostStatus(
        gh,
        c,
        context,
        "pending",
        `${name}: the cached build could not be restored; rebuilding`,
        url,
        io,
    );
    for (const lane of lanes.split(",").filter(isLane)) {
        // A pending lane replaces a required check. Re-read the waiver immediately
        // before this write so E2E/Override stays success with its marker. The build
        // status above stays the real pending or, on a later failure, the real error.
        const override = await hasE2EOverride(gh, c, io);
        const adjusted = laneStatusUnderOverride("pending", laneDescription(lane, `waiting for ${context}`), override);
        await tryPostStatus(
            gh,
            c,
            laneContext(lane),
            adjusted.state,
            adjusted.description,
            laneStatusUrl(env, c, lane),
            io,
        );
    }
    try {
        await gh.post(`/repos/${repoPath(c.repo)}/actions/workflows/${BUILD_WORKFLOW}/dispatches`, {
            ref: c.ref,
            inputs: { ...laneInputs(c, lanes), target },
        });
    } catch (e) {
        // Never retried, win or lose: a non-GitHubError dispatch may already have been accepted. Either way nothing
        // will settle this build's pending status, so it is reported here.
        const why = e instanceof GitHubError ? "could not be dispatched" : DISPATCH_SILENT;
        io.error(`could not dispatch ${BUILD_WORKFLOW}: ${why}: ${messageOf(e)}`);
        await postStatus(
            gh,
            c,
            context,
            "error",
            `${name}: the cached build could not be restored, and ${BUILD_WORKFLOW} ${why}`,
            url,
        );
        return;
    }
    io.output("rebuilding", "true");
    io.log(`${context}: the cached build could not be restored; dispatched ${BUILD_WORKFLOW} for ${lanes}`);
}

/**
 * In a build run whose start failed: the dispatcher posted the build and its lanes pending, so each gets an error
 * rather than staying so. The inputs were refused, so only what checks out is posted on.
 */
export async function buildRefused(env: Env, gh: Gh, io: Io): Promise<void> {
    const c: Common = {
        repo: envValue(env, "REPO"),
        ref: envValue(env, "REF"),
        sha: envValue(env, "SHA").toLowerCase(),
        pr: envValue(env, "PR"),
        account: "",
        channel: "",
        server: "",
        image: "",
    };
    const target = envValue(env, "TARGET");
    if (!REPO_NAME.test(c.repo) || !SHA.test(c.sha) || !isTarget(target)) {
        io.log("no commit or build to post on");
        return;
    }
    const url = envValue(env, "URL");
    const context = BUILD_CONTEXT[target];
    await tryPostStatus(
        gh,
        c,
        context,
        "error",
        `${BUILD_NAME[target]}: did not start, its inputs were refused`,
        url,
        io,
    );
    const lanes = envValue(env, "LANES").replace(/\s/g, "").split(",").filter(isLane);
    for (const lane of lanes.filter((lane) => LANE_TARGET[lane] === target)) {
        // The build status above stays the real error. Re-read E2E/Override immediately
        // before this lane so a waiver applied while start waited is the one posted.
        const override = await hasE2EOverride(gh, c, io);
        const adjusted = laneStatusUnderOverride(
            "error",
            laneDescription(lane, `not run: ${context} did not start`),
            override,
        );
        await tryPostStatus(
            gh,
            c,
            laneContext(lane),
            adjusted.state,
            adjusted.description,
            laneStatusUrl(env, c, lane),
            io,
        );
    }
    io.log(`${context}: error; ${lanes.length} lane(s) not run`);
}

/**
 * The lanes' and builds' commit statuses, and each lane's device inputs, for workflows that post or pass them:
 * contexts and devices by lane, builds (context and name) by target.
 */
export function lanes(io: Io): void {
    io.output("contexts", JSON.stringify(Object.fromEntries(LANES.map((lane) => [lane, laneContext(lane)]))));
    io.output("devices", JSON.stringify(Object.fromEntries(LANES.map((lane) => [lane, deviceInputs(lane)]))));
    io.output("labels", JSON.stringify(Object.fromEntries(LANES.map((lane) => [lane, laneLabel(lane)]))));
    io.output(
        "builds",
        JSON.stringify(
            Object.fromEntries(
                TARGETS.map((target) => [target, { context: BUILD_CONTEXT[target], name: BUILD_NAME[target] }]),
            ),
        ),
    );
}

export function refuse(io: Io, reason: string): never {
    io.error(reason);
    throw new Halt(1);
}
