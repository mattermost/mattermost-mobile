import { startBuilds } from "./build.ts";
import type { Pull } from "./common.ts";
import {
    DEFAULT_LANES,
    PR_LANES,
    PR_NUMBER,
    REPO_NAME,
    SERVER_IMAGE,
    SHA,
    TRUSTED,
    firstBadLane,
    isLane,
    isSsoLane,
    laneContext,
    repoPath,
} from "./common.ts";
import { GitHubError } from "./github.ts";
import type { Gh } from "./github.ts";
import { impact } from "./impact.ts";
import { Halt } from "./io.ts";
import type { Env, Io } from "./io.ts";
import { envValue } from "./io.ts";
import { touchesSso } from "./sso.ts";

const DEFAULT_LANE_LIST = DEFAULT_LANES.join(",");
const REQUIRED = [
    "e2e-test/detox-ios",
    "e2e-test/detox-android",
    "e2e-test/detox-ipad",
    "e2e-test/maestro-ios",
    "e2e-test/maestro-android",
] as const;

/** Decides whether this ci result starts E2E Tests. A refusal of a hand run exits 1. */
export async function decide(env: Env, gh: Gh, io: Io): Promise<void> {
    const event = envValue(env, "EVENT");
    const dryRun = envValue(env, "DRY_RUN") === "true";
    const enabled = envValue(env, "ENABLED") === "true";
    const repo = envValue(env, "REPO");

    const hand = event === "workflow_dispatch";
    let sha: string;
    let pr: string;
    let lanes: string;
    let account: string;
    let channel: string;
    let server: string;
    let image: string;
    if (hand) {
        sha = envValue(env, "INPUT_SHA").toLowerCase();
        pr = envValue(env, "INPUT_PR").replace(/\s/g, "");
        lanes = envValue(env, "INPUT_LANES").replace(/\s/g, "");
        account = (envValue(env, "INPUT_ACCOUNT") || "prod").toLowerCase();
        channel = (envValue(env, "INPUT_CHANNEL") || "v1").toLowerCase();
        server = envValue(env, "INPUT_SERVER") || "master";
        image = envValue(env, "INPUT_IMAGE");
    } else {
        sha = envValue(env, "RUN_SHA").toLowerCase();
        pr = "";
        lanes = DEFAULT_LANE_LIST;
        // E2E_TEST_STACK_ACCOUNT and E2E_TEST_STACK_CHANNEL from the workflow. Unset is prod on the v1 channel.
        account = (envValue(env, "INPUT_ACCOUNT") || "prod").toLowerCase();
        channel = (envValue(env, "INPUT_CHANNEL") || "v1").toLowerCase();
        server = "master";
        image = "";
    }

    if (!SHA.test(sha)) return finish(io, event, dryRun, "refuse", "commit_sha must be a full 40-character SHA", true);
    if (pr && !PR_NUMBER.test(pr))
        return finish(io, event, dryRun, "refuse", "pr_number must be a pull request number, or empty", true);
    const cleaned = cleanLanes(lanes);
    if (cleaned.error) return finish(io, event, dryRun, "refuse", cleaned.error, true);
    lanes = cleaned.lanes;
    if (account !== "prod" && account !== "dev")
        return finish(io, event, dryRun, "refuse", "e2e_test_stack_account must be prod or dev", true);
    if (channel !== "v1" && channel !== "edge")
        return finish(io, event, dryRun, "refuse", "e2e_test_stack_channel must be v1 or edge", true);
    if (server !== "master" && server !== "latest" && server !== "esr")
        return finish(io, event, dryRun, "refuse", "e2e_test_stack_server must be master, latest or esr", true);
    if (image && !SERVER_IMAGE.test(image))
        return finish(
            io,
            event,
            dryRun,
            "refuse",
            "the server image must be a tag of mattermost/ or mattermostdevelopment/ mattermost-enterprise-edition or mattermost-enterprise-fips-edition",
            true,
        );

    const runRepo = envValue(env, "RUN_REPO");
    const runBranch = envValue(env, "RUN_BRANCH");
    const runEvent = envValue(env, "RUN_EVENT");
    let ref = "";
    let fork = false;
    if (hand && !pr) {
        ref = envValue(env, "DISPATCH_REF");
        if (!TRUSTED.test(ref))
            return finish(
                io,
                event,
                dryRun,
                "refuse",
                "a hand run without pr_number must be started from main or a release-<major>.<minor> branch",
                true,
            );
    } else if (!hand && runRepo !== repo) {
        if (runEvent !== "pull_request")
            return finish(io, event, dryRun, "refuse", `ci in ${runRepo} was not a pull request`, false);
        pr = pick(await forkPullsFor(gh, repo, runRepo, runBranch, io, event, dryRun), runRepo, sha, runBranch);
        if (!pr)
            return finish(
                io,
                event,
                dryRun,
                "refuse",
                `no open fork pull request into main or a release branch has head ${sha}`,
                false,
            );
        fork = true;
    } else if (!hand) {
        if (runEvent === "pull_request") {
            pr = pickFromEvent(envValue(env, "RUN_PRS"), sha, runBranch);
            if (!pr) pr = pick(await pullsFor(gh, repo, sha, io, event, dryRun), repo, sha, runBranch);
            if (!pr)
                return finish(
                    io,
                    event,
                    dryRun,
                    "refuse",
                    `no open pull request into main or a release branch has head ${sha}`,
                    false,
                );
        } else {
            ref = runBranch;
            if (!TRUSTED.test(ref))
                return finish(
                    io,
                    event,
                    dryRun,
                    "refuse",
                    `ci completed on ${ref}, which is not main or a release-<major>.<minor> branch`,
                    false,
                );
        }
    }

    let changedFiles = "";
    if (pr) {
        let pull: Pull;
        try {
            pull = (await gh.json(`/repos/${repoPath(repo)}/pulls/${pr}`)) as Pull;
        } catch (e) {
            if (!(e instanceof GitHubError)) throw e;
            return finish(io, event, dryRun, "refuse", `could not read pull request ${pr}`, hand);
        }
        const headRepo = pull.head?.repo?.full_name ?? "";
        const base = pull.base?.ref ?? "";
        if (headRepo !== repo) fork = true;
        if (!TRUSTED.test(base))
            return finish(
                io,
                event,
                dryRun,
                "refuse",
                `pull request ${pr} targets ${base}, not main or a release-<major>.<minor> branch`,
                hand,
            );
        if (pull.state !== "open")
            return finish(io, event, dryRun, "refuse", `pull request ${pr} is ${pull.state}`, hand);
        if (pull.head?.sha !== sha)
            return finish(
                io,
                event,
                dryRun,
                "refuse",
                `pull request ${pr} head is ${pull.head?.sha}, not ${sha}`,
                hand,
            );
        ref = base;
        changedFiles = pull.changed_files == null ? "" : String(pull.changed_files);
    }
    // A pull request runs only its own lanes. A hand run names its lanes, so that choice stands.
    const prLanes = !hand && pr !== "";
    if (prLanes) lanes = PR_LANES.join(",");
    if (fork) {
        // The Maestro lanes run the existing template, which is not fork-safe, and the SSO lanes hand the
        // identity provider's admin credentials to the code under test.
        lanes = lanes
            .split(",")
            .filter((lane) => !lane.startsWith("maestro-") && !isSsoLane(lane))
            .join(",");
        if (!lanes)
            return finish(
                io,
                event,
                dryRun,
                "refuse",
                `pull request ${pr} is from a fork, which runs only the Detox lanes`,
                hand,
            );
    }

    if (hand) {
        const body = (await gh.json(
            `/repos/${repoPath(repo)}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=1`,
        )) as { workflow_runs?: { status?: string | null; conclusion?: string | null }[] };
        const run = body.workflow_runs?.[0];
        if (!run) return finish(io, event, dryRun, "refuse", `commit ${sha} has no ci run`, true);
        const status = run.status == null ? "null" : String(run.status);
        const conclusion = run.conclusion == null ? "" : String(run.conclusion);
        if (status !== "completed" || conclusion !== "success")
            return finish(io, event, dryRun, "refuse", `ci for ${sha} is ${status}/${conclusion}, not success`, true);
    }

    let decision: "dispatch" | "skip" = "dispatch";
    let reason: string;
    let sso = false;
    // Whether the required lanes are skipped, so their statuses are posted, while only the SSO lane starts.
    let postSkip = false;
    if (fork) {
        reason = `pull request ${pr} is from a fork; running ${lanes}`;
    } else if (pr) {
        const filtered = await filterPullRequest(gh, repo, pr, envValue(env, "PATHS"), changedFiles);
        decision = filtered.decision;
        reason = filtered.reason;
        // Only the Android SSO lane runs on a pull request, and only when the pull request touches SSO. That holds
        // even when no changed file is app-impacting: the skip stands for the required lanes, whose skipped statuses
        // are still posted, and only the SSO lane starts.
        // A dispatch without a file list (labels or files unreadable) counts as touching SSO, as the filter runs E2E on
        // doubt.
        const ssoTouched =
            !hand && (filtered.files === undefined ? decision === "dispatch" : touchesSso(filtered.files));
        let skipStands = decision === "skip";
        if (skipStands) {
            const blocker = await skipBlocker(gh, repo, pr, sha);
            if (blocker) {
                decision = "dispatch";
                reason = blocker;
                skipStands = false;
            } else if (ssoTouched) {
                postSkip = true;
                lanes = "detox-android-sso";
                sso = true;
            }
        }
        if (!skipStands && ssoTouched) {
            lanes = addLanes(lanes, ["detox-android-sso"]);
            sso = true;
        }
    } else {
        reason = `ci passed on ${ref}`;
        // A push to main or a release branch runs both SSO lanes when the commit touches SSO. A commit whose
        // files cannot be read counts as touching it, as the pull request filter runs E2E on doubt.
        if (!hand && (await pushTouchesSso(gh, repo, ref, sha))) {
            lanes = addLanes(lanes, ["detox-ios-sso", "detox-android-sso"]);
            sso = true;
        }
    }
    if (sso) reason = `${reason}; it touches SSO, so the SSO lanes run`;

    const start = (decision === "dispatch" || postSkip) && !dryRun;
    const post = (decision === "skip" || postSkip) && enabled && !dryRun && pr !== "";
    io.output("decision", decision);
    io.output("reason", reason);
    io.output("start", String(start));
    io.output("post", String(post));
    io.output("ref", ref);
    io.output("sha", sha);
    io.output("pr", pr);
    io.output("lanes", lanes);
    // The required lanes this pull request does not run, whose statuses statuses settles.
    io.output("unrun-lanes", prLanes ? DEFAULT_LANES.filter((lane) => !lanes.split(",").includes(lane)).join(",") : "");
    io.output("account", account);
    io.output("channel", channel);
    io.output("server", server);
    io.output("server-image", image);
    io.output("fork", String(fork));
    io.log(`${decision}: ${reason}`);
    const lines = ["### E2E Tests Dispatch", "", `- Decision: \`${decision}\``, `- ${reason}`];
    if (pr) lines.push(`- Pull request: ${pr}`);
    lines.push(`- Ref: \`${ref}\``, `- Commit: \`${sha}\``);
    if (dryRun) lines.push("- Dry run: nothing dispatched");
    io.summary(`${lines.join("\n")}\n`);
}

/**
 * Starts e2e-test-ci.yml on the decided ref, or with BUILD_DISPATCH, each build's own run first (see build.ts). Every
 * value is checked again before the dispatch.
 */
export async function start(env: Env, gh: Gh, io: Io): Promise<void> {
    const ref = envValue(env, "REF");
    const sha = envValue(env, "SHA");
    const pr = envValue(env, "PR");
    const lanes = envValue(env, "LANES");
    const account = envValue(env, "ACCOUNT");
    const channel = envValue(env, "CHANNEL");
    const server = envValue(env, "SERVER");
    const image = envValue(env, "IMAGE");
    const repo = envValue(env, "GH_REPO");

    if (!TRUSTED.test(ref)) return refuseStart(io, `refusing to dispatch onto ${ref}`);
    if (!SHA.test(sha)) return refuseStart(io, `refusing to dispatch commit ${sha}`);
    if (!REPO_NAME.test(repo)) return refuseStart(io, "refusing to dispatch without a repository");
    if (pr && !PR_NUMBER.test(pr)) return refuseStart(io, `refusing to dispatch pull request ${pr}`);
    if (account !== "prod" && account !== "dev") return refuseStart(io, `refusing account ${account}`);
    if (channel !== "v1" && channel !== "edge") return refuseStart(io, `refusing channel ${channel}`);
    if (server !== "master" && server !== "latest" && server !== "esr")
        return refuseStart(io, `refusing server ${server}`);
    const bad = firstBadLane(lanes);
    if (bad !== undefined) return refuseStart(io, `refusing lane ${bad}`);
    if (image && !SERVER_IMAGE.test(image)) return refuseStart(io, "refusing server image");

    if (envValue(env, "BUILD_DISPATCH") === "true")
        return startBuilds(env, gh, io, { repo, ref, sha, pr, account, channel, server, image }, lanes);

    const inputs: Record<string, string> = {
        commit_sha: sha,
        lanes,
        e2e_test_stack_account: account,
        e2e_test_stack_channel: channel,
        e2e_test_stack_server: server,
    };
    if (pr) inputs.pr_number = pr;
    if (image) inputs.e2e_test_stack_server_image = image;
    await gh.post(`/repos/${repoPath(repo)}/actions/workflows/e2e-test-ci.yml/dispatches`, { ref, inputs });
    io.log(`Dispatched E2E Tests on ${ref} for ${sha}`);
}

/** Posts a success on each required e2e-test/* context when a same-repo pull request was skipped. */
export async function statuses(env: Env, gh: Gh, io: Io): Promise<void> {
    const pr = envValue(env, "PR");
    const sha = envValue(env, "SHA");
    const reason = envValue(env, "REASON");
    const repo = envValue(env, "REPO");
    const url = envValue(env, "URL");
    const only = envValue(env, "ONLY_LANES");
    if (!pr) {
        io.log("no pull request, so no required status to settle");
        return;
    }
    if (!SHA.test(sha)) return refuseStart(io, `refusing to post a status for ${sha}`);
    let contexts: readonly string[] = REQUIRED;
    let description = reason.includes("E2E/Override")
        ? "E2E tests skipped — E2E/Override"
        : "E2E tests skipped — no app-impacting changes";
    if (only) {
        // Lanes a pull request does not run: main and release branches run them.
        const bad = firstBadLane(only);
        if (bad !== undefined) return refuseStart(io, `refusing lane ${bad}`);
        contexts = only.split(",").filter(isLane).map(laneContext);
        description = "E2E lane not run on pull requests — runs on main and release branches";
    }
    for (const context of contexts) {
        await gh.post(`/repos/${repoPath(repo)}/statuses/${sha}`, {
            state: "success",
            context,
            description,
            target_url: url,
        });
        io.log(`${context}: success (${description})`);
    }
}

function refuseStart(io: Io, reason: string): never {
    io.error(reason);
    throw new Halt(1);
}

function finish(io: Io, event: string, dryRun: boolean, decision: "refuse", reason: string, fail: boolean): never {
    io.output("decision", decision);
    io.output("reason", reason);
    io.log(`${decision}: ${reason}`);
    const lines = ["### E2E Tests Dispatch", "", `- Decision: \`${decision}\``, `- ${reason}`];
    if (dryRun) lines.push("- Dry run: nothing dispatched");
    io.summary(`${lines.join("\n")}\n`);
    if (fail && event === "workflow_dispatch") {
        io.error(reason);
        throw new Halt(1);
    }
    io.notice(reason);
    throw new Halt(0);
}

async function pullsFor(gh: Gh, repo: string, sha: string, io: Io, event: string, dryRun: boolean): Promise<Pull[]> {
    try {
        const pulls = await gh.json(`/repos/${repoPath(repo)}/commits/${sha}/pulls`);
        if (!Array.isArray(pulls)) throw new GitHubError(0, "pulls response was not a list");
        return pulls as Pull[];
    } catch (e) {
        if (!(e instanceof GitHubError)) throw e;
        finish(io, event, dryRun, "refuse", `could not list pull requests for ${sha}`, false);
    }
}

const REPO_FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Open pull requests in repo whose head branch is runBranch of the fork runRepo. GET /commits/{sha}/pulls returns
 * nothing for a commit that exists only in a fork, so the fork's pull requests are listed by head instead.
 * runRepo and runBranch come from the ci run and are only a search key: pick() still checks the sha, branch,
 * head repository, state and base on what the API returns, and the sha must still be the pull request's head.
 */
async function forkPullsFor(
    gh: Gh,
    repo: string,
    runRepo: string,
    runBranch: string,
    io: Io,
    event: string,
    dryRun: boolean,
): Promise<Pull[]> {
    if (!REPO_FULL_NAME.test(runRepo) || !runBranch) return [];
    const owner = runRepo.split("/")[0];
    try {
        const head = encodeURIComponent(`${owner}:${runBranch}`);
        const pulls = await gh.json(`/repos/${repoPath(repo)}/pulls?state=open&head=${head}&per_page=100`);
        if (!Array.isArray(pulls)) throw new GitHubError(0, "pulls response was not a list");
        return pulls as Pull[];
    } catch (e) {
        if (!(e instanceof GitHubError)) throw e;
        finish(io, event, dryRun, "refuse", `could not list pull requests of ${runRepo} ${runBranch}`, false);
    }
}

/** The lowest numbered open pull request into a trusted base whose head is still this commit and repository. */
function pick(pulls: Pull[], repo: string, sha: string, branch: string): string {
    const matches = pulls
        .filter(
            (pull) =>
                pull.state === "open" &&
                pull.head?.sha === sha &&
                pull.head?.ref === branch &&
                (pull.head?.repo?.full_name ?? "") === repo &&
                TRUSTED.test(pull.base?.ref ?? ""),
        )
        .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    const number = matches[0]?.number;
    return number == null ? "" : String(number);
}

/** The first pull request on the ci payload whose head is still this commit. */
function pickFromEvent(raw: string, sha: string, branch: string): string {
    if (!raw) return "";
    const pulls = JSON.parse(raw) as unknown;
    if (!Array.isArray(pulls)) return "";
    for (const pull of pulls as Pull[]) {
        if (pull?.head?.sha === sha && pull.head?.ref === branch && pull.number != null) return String(pull.number);
    }
    return "";
}

async function filterPullRequest(
    gh: Gh,
    repo: string,
    pr: string,
    pathsJson: string,
    changedFiles: string,
): Promise<{ decision: "dispatch" | "skip"; reason: string; files?: string }> {
    let names: string[];
    try {
        const labels = (await gh.pages(`/repos/${repoPath(repo)}/issues/${pr}/labels?per_page=100`)) as {
            name?: string;
        }[];
        names = labels.map((label) => label.name ?? "");
    } catch {
        return { decision: "dispatch", reason: `labels of pull request ${pr} could not be read; running E2E` };
    }
    if (names.includes("E2E/Override"))
        return { decision: "skip", reason: `E2E/Override is set on pull request ${pr}` };
    if (!pathsJson.trim()) return { decision: "dispatch", reason: "the path list is empty; running E2E" };

    let files: { filename?: string; previous_filename?: string | null }[];
    try {
        files = (await gh.pages(`/repos/${repoPath(repo)}/pulls/${pr}/files?per_page=100`)) as {
            filename?: string;
            previous_filename?: string | null;
        }[];
    } catch {
        return { decision: "dispatch", reason: `the file list of pull request ${pr} could not be read; running E2E` };
    }

    const listed = files.length;
    if (!/^[0-9]+$/.test(changedFiles) || listed >= 3000 || listed !== Number(changedFiles)) {
        if (listed >= 3000)
            return {
                decision: "dispatch",
                reason: `the file list of pull request ${pr} reached the 3000-file API limit; running E2E`,
            };
        if (/^[0-9]+$/.test(changedFiles))
            return {
                decision: "dispatch",
                reason: `the file list of pull request ${pr} lists ${listed} of ${changedFiles} changed files; running E2E`,
            };
        return {
            decision: "dispatch",
            reason: `the file list of pull request ${pr} could not be checked against its changed files; running E2E`,
        };
    }

    const tsv = files.map((file) => `${file.filename ?? ""}\t${file.previous_filename ?? ""}`).join("\n");
    const result = impact(pathsJson, tsv);
    // The files are always returned, so that a pull request touching only SSO paths, which paths.json does not
    // treat as app-impacting, still runs the SSO lane.
    if (result === "miss")
        return { decision: "skip", reason: `pull request ${pr} has no app-impacting files`, files: tsv };
    if (result === "hit")
        return { decision: "dispatch", reason: `pull request ${pr} changes app-impacting files`, files: tsv };
    return { decision: "dispatch", reason: "the impact filter failed; running E2E", files: tsv };
}

/** The lanes with these added, each once. */
function addLanes(lanes: string, extra: string[]): string {
    const chosen = lanes.split(",");
    for (const lane of extra) if (!chosen.includes(lane)) chosen.push(lane);
    return chosen.join(",");
}

/** The most files GET /commits/{sha} lists, so a commit that reaches it may have more. */
const COMMIT_FILE_LIMIT = 300;

/**
 * The commit the push to branch started from, read from the repository's recent push events. "" means a new branch
 * (an all-zero before commit), and undefined means it is unknown: not in the events, which can lag, or a failed read.
 */
async function pushBefore(gh: Gh, repo: string, branch: string, sha: string): Promise<string | undefined> {
    try {
        const events = await gh.json(`/repos/${repoPath(repo)}/events?per_page=100`);
        if (!Array.isArray(events)) return undefined;
        for (const event of events as { type?: string; payload?: { ref?: string; head?: string; before?: string } }[]) {
            if (
                event?.type !== "PushEvent" ||
                event.payload?.head !== sha ||
                event.payload.ref !== `refs/heads/${branch}`
            )
                continue;
            const before = (event.payload.before ?? "").toLowerCase();
            if (/^0+$/.test(before)) return "";
            return SHA.test(before) ? before : undefined;
        }
    } catch {
        // Unknown before commit.
    }
    return undefined;
}

/**
 * Whether the push to branch touches SSO, over its whole before..after range when the before commit is found. When it
 * is unknown, or the push starts a new branch (an all-zero before commit), it may hold several commits, so it counts
 * as touching SSO. Any doubt, a failed read or a full file list, says it does.
 */
async function pushTouchesSso(gh: Gh, repo: string, branch: string, sha: string): Promise<boolean> {
    try {
        const before = await pushBefore(gh, repo, branch, sha);
        // A new branch (an empty before) may hold several commits that the head commit alone does not show.
        if (!before) return true;
        const url = `/repos/${repoPath(repo)}/compare/${before}...${sha}?per_page=${COMMIT_FILE_LIMIT}`;
        const commit = (await gh.json(url)) as {
            files?: { filename?: string; previous_filename?: string | null }[];
        };
        const files = commit.files;
        if (!Array.isArray(files) || files.length >= COMMIT_FILE_LIMIT) return true;
        return touchesSso(files.map((file) => `${file.filename ?? ""}\t${file.previous_filename ?? ""}`).join("\n"));
    } catch {
        return true;
    }
}

/**
 * Why a skip cannot be posted on sha, read after the labels and files. Commit statuses belong to the SHA, so a skip
 * must not show on another open pull request with the same head, or on a head the pull request has moved past.
 */
async function skipBlocker(gh: Gh, repo: string, pr: string, sha: string): Promise<string | undefined> {
    let pulls: Pull[];
    try {
        pulls = (await gh.pages(`/repos/${repoPath(repo)}/commits/${sha}/pulls?per_page=100`)) as Pull[];
    } catch {
        return `the pull requests of ${sha} could not be read; running E2E`;
    }
    const heads = pulls
        .filter((pull) => pull.state === "open" && pull.head?.sha === sha && pull.number != null)
        .map((pull) => String(pull.number));
    if (!heads.includes(pr)) return `pull request ${pr} moved off ${sha} while its files were read; running E2E`;
    const others = heads.filter((number) => number !== pr);
    if (others.length > 0) return `${sha} is also the head of pull request ${others.join(", ")}; running E2E`;
    return undefined;
}

function cleanLanes(raw: string): { lanes: string; error?: string } {
    const seen = new Set<string>();
    const lanes: string[] = [];
    for (const name of raw.split(",")) {
        if (!name) continue;
        if (!isLane(name)) return { lanes: "", error: `unknown lane ${name}` };
        if (!seen.has(name)) {
            seen.add(name);
            lanes.push(name);
        }
    }
    if (lanes.length === 0) return { lanes: "", error: "lanes names no lane" };
    return { lanes: lanes.join(",") };
}
