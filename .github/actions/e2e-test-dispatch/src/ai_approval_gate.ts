import type { Gh } from "./github.ts";
import { Halt, envValue, type Env, type Io } from "./io.ts";
import { clampDescription } from "./macos_queue.ts";

/**
 * Holds a v2 run until the AI reviewer (coderabbitai[bot] by default) has approved the commit under test, with a commit status as the report.
 *
 * A pull request keeps the verdicts the reviewer gave earlier commits, so only a review made on this exact commit counts,
 * and the latest of those wins. An approval passes at once. Anything else (no review yet, only comments, requested
 * changes) is waited on, because the reviewer may still review or approve; when the time limit passes the gate fails.
 * It reads nothing it keeps, so re-running the job re-reads the reviews and decides again.
 */

const DEFAULT_REVIEWER = "coderabbitai[bot]";
const DEFAULT_CONTEXT = "e2e-test/ai-approval-gate";
const DEFAULT_POLL_SECONDS = 60;
const DEFAULT_MAX_WAIT_MINUTES = 30;
const SHA = /^[0-9a-f]{40}$/;

/** What the reviewer last said about the commit. */
export type Verdict = "approved" | "changes_requested" | "commented" | "dismissed" | "none";

interface Review {
    login: string;
    commit: string;
    state: string;
    submittedAt: string;
}

function asObject(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function parseReviews(items: unknown[]): Review[] {
    return items.map((raw) => {
        const review = asObject(raw);
        const text = (value: unknown) => (typeof value === "string" ? value : "");
        return {
            login: text(asObject(review.user).login),
            commit: text(review.commit_id),
            state: text(review.state),
            submittedAt: text(review.submitted_at),
        };
    });
}

/** The reviewer's latest review of this commit; pending reviews have no submit time and are not a verdict. */
export function verdictFor(items: unknown[], reviewer: string, sha: string): Verdict {
    const mine = parseReviews(items)
        .filter((r) => r.login === reviewer && r.commit === sha && r.submittedAt !== "")
        .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
    const latest = mine.at(-1);
    switch (latest?.state) {
        case "APPROVED":
            return "approved";
        case "CHANGES_REQUESTED":
            return "changes_requested";
        case "COMMENTED":
            return "commented";
        case "DISMISSED":
            return "dismissed";
        default:
            return "none";
    }
}

const WAITING_ON: Record<Exclude<Verdict, "approved">, string> = {
    none: "has not reviewed this commit yet",
    commented: "has only commented on this commit",
    changes_requested: "requested changes on this commit",
    dismissed: "review of this commit was dismissed",
};

export function waitingDescription(verdict: Exclude<Verdict, "approved">, waitedMinutes: number): string {
    return clampDescription(`Waiting for AI review approval: it ${WAITING_ON[verdict]} (${waitedMinutes} min)`);
}

export function failedDescription(verdict: Verdict, limitMinutes: number): string {
    const last = verdict === "approved" ? "approved" : WAITING_ON[verdict];
    return clampDescription(`AI review did not approve this commit within ${limitMinutes} min: it ${last}`);
}

function positiveInt(value: string, fallback: number): number {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export interface GateDeps {
    sleep?: Sleep;
    now?: () => number;
}

/** Waits for the AI reviewer's approval of the commit; returns on approval and throws Halt(1) after the time limit. */
export async function aiApprovalGate(env: Env, gh: Gh, io: Io, deps: GateDeps = {}): Promise<void> {
    const repo = envValue(env, "REPO");
    const pr = envValue(env, "PR");
    const sha = envValue(env, "SHA");
    const url = envValue(env, "URL");
    const reviewer = envValue(env, "REVIEWER") || DEFAULT_REVIEWER;
    const context = envValue(env, "CONTEXT") || DEFAULT_CONTEXT;
    const limitMinutes = positiveInt(envValue(env, "MAX_WAIT_MINUTES"), DEFAULT_MAX_WAIT_MINUTES);
    const pollMs = positiveInt(envValue(env, "POLL_SECONDS"), DEFAULT_POLL_SECONDS) * 1000;
    const sleep = deps.sleep ?? realSleep;
    const now = deps.now ?? Date.now;

    if (!pr) {
        io.log("no pull request, so no AI review approval to wait for");
        return;
    }
    if (!SHA.test(sha) || !/^[0-9]+$/.test(pr)) {
        io.error(`refusing to gate pull request '${pr}' at '${sha}'`);
        throw new Halt(1);
    }

    const post = async (state: "pending" | "success" | "failure", description: string) => {
        try {
            await gh.post(`/repos/${repo}/statuses/${sha}`, { state, context, description, target_url: url });
        } catch (error) {
            // The status is the report; the job's own result is the gate.
            io.notice(`could not post the ${state} status: ${String(error)}`);
        }
    };

    const started = now();
    let lastPosted = "";
    let verdict: Verdict = "none";
    for (;;) {
        try {
            verdict = verdictFor(await gh.pages(`/repos/${repo}/pulls/${pr}/reviews?per_page=100`), reviewer, sha);
        } catch (error) {
            // Tried again at the next look; if it never works, the time limit fails the gate.
            io.notice(`could not read the reviews of #${pr}: ${String(error)}`);
        }
        if (verdict === "approved") {
            io.log(`${reviewer} approved ${sha}`);
            await post("success", "AI review approved this commit");
            return;
        }
        const waited = Math.floor((now() - started) / 60_000);
        const description = waitingDescription(verdict, waited);
        io.log(description);
        if (description !== lastPosted) {
            lastPosted = description;
            await post("pending", description);
        }
        if (now() - started >= limitMinutes * 60_000) break;
        await sleep(pollMs);
    }

    const failed = failedDescription(verdict, limitMinutes);
    await post("failure", failed);
    io.error(`${failed}. Re-run the workflow once the AI review has approved ${sha}.`);
    throw new Halt(1);
}
