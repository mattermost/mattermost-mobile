import {
    buildRefused,
    buildSource,
    buildStart,
    fingerprints,
    finalize,
    fingerprint,
    lanes,
    restoreFallback,
} from "./build.ts";
import { decide, start, statuses } from "./dispatch.ts";
import { aiApprovalGate } from "./ai_approval_gate.ts";
import { github } from "./github.ts";
import { macosCapacity, macosWatch, parseRepos } from "./macos_queue.ts";
import { stage } from "./stage.ts";
import type { Env } from "./io.ts";
import { envValue, runnerIo } from "./io.ts";

/** A failure reported on purpose, without a stack. */
export class ActionError extends Error {}
ActionError.prototype.name = "ActionError";

/** Runs the action named, the way its action.yml invokes this bundle. */
export async function run(name: string | undefined, env: Env): Promise<void> {
    const io = runnerIo(env);
    const gh = github(envValue(env, "GH_TOKEN"));
    switch (name) {
        case "decide":
            return decide(env, gh, io);
        case "start":
            return start(env, gh, io);
        case "statuses":
            return statuses(env, gh, io);
        case "fingerprints":
            return fingerprints(env, gh, io);
        case "fingerprint":
            return fingerprint(env, gh, io);
        case "build-start":
            return buildStart(env, gh, io);
        case "finalize":
            return finalize(env, gh, io);
        case "build-refused":
            return buildRefused(env, gh, io);
        case "lanes":
            return lanes(io);
        case "build-source":
            return buildSource(env, gh, io);
        case "restore-fallback":
            return restoreFallback(env, gh, io);
        case "stage":
            return stage(env, io);
        case "macos-capacity": {
            // The own repository is read with the workflow's token; each other one needs COUNT_TOKEN, which can read it.
            const own = envValue(env, "REPO");
            const countToken = envValue(env, "COUNT_TOKEN");
            const countRepos = parseRepos(envValue(env, "COUNT_REPOS")).flatMap((repo) => {
                if (repo === own) return [{ repo, gh }];
                if (countToken) return [{ repo, gh: github(countToken) }];
                io.notice(`not counting macOS jobs in ${repo}: no token that can read it was given`);
                return [];
            });
            if (!countRepos.some(({ repo }) => repo === own)) countRepos.unshift({ repo: own, gh });
            return macosCapacity(env, gh, io, { countRepos });
        }
        case "ai-approval-gate":
            return aiApprovalGate(env, gh, io);
        case "macos-watch":
            return macosWatch(env, gh, io);
        default:
            throw new ActionError(
                `no action ${JSON.stringify(name ?? "")}; the bundle runs decide, start, statuses, fingerprints, fingerprint, build-start, finalize, build-refused, lanes, build-source, restore-fallback, stage, macos-capacity, macos-watch, ai-approval-gate`,
            );
    }
}
