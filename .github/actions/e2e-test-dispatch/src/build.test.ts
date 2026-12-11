import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    buildDescription,
    buildRefused,
    buildSource,
    buildStart,
    buildsFor,
    cacheVersionOf,
    finalize,
    fingerprintOf,
    fingerprints,
    lanes,
    lookupsFrom,
    pathsFor,
    restoreFallback,
    saveText,
} from "./build.ts";
import type { Git } from "./build.ts";
import { LANES, SSO_LANES, isSsoLane, laneLabel, type Lane } from "./common.ts";
import { start } from "./dispatch.ts";
import type { Gh } from "./github.ts";
import { GitHubError } from "./github.ts";
import { Halt } from "./io.ts";
import type { Env, Io } from "./io.ts";

const laneText = (lane: Lane, text: string) => `Mobile E2E on e2e-test-stack (${laneLabel(lane)}): ${text}`;

const SHA = "a".repeat(40);
const OLD = "b".repeat(40);
const REPO = "mattermost/mattermost-mobile";
const PATHS = JSON.stringify({
    fingerprintShared: ["app/"],
    fingerprintByPlatform: { ios: ["ios/"], "android-detox": ["android/"], "android-maestro": ["android/"] },
    triggerExtra: [],
});
const ACTION = "      env:\n        CACHE_VERSION: '1'\n        PLATFORM: x\n";

function io(): Io & { outputs: Record<string, string>; errors: string[]; logs: string[] } {
    const outputs: Record<string, string> = {};
    const errors: string[] = [];
    const logs: string[] = [];
    return {
        outputs,
        errors,
        logs,
        output: (name, value) => {
            outputs[name] = value;
        },
        summary: () => undefined,
        log: (line) => logs.push(line),
        error: (line) => errors.push(line),
        notice: () => undefined,
    };
}

function client(routes: {
    json?: (path: string, options?: { timeoutMs?: number }) => unknown;
    text?: (path: string) => string;
    pages?: (path: string) => unknown[];
    post?: (path: string) => void;
}): Gh & { posts: { path: string; body: Record<string, unknown> }[] } {
    const posts: { path: string; body: Record<string, unknown> }[] = [];
    return {
        posts,
        json: async (path, options) => {
            if (!routes.json) throw new Error(`unexpected json ${path}`);
            return routes.json(path, options);
        },
        text: async (path) => {
            if (!routes.text) throw new Error(`unexpected text ${path}`);
            return routes.text(path);
        },
        pages: async (path) => {
            if (!routes.pages) return [];
            return routes.pages(path);
        },
        post: async (path, body) => {
            routes.post?.(path);
            posts.push({ path, body: body as Record<string, unknown> });
        },
    };
}

const files = (path: string) => (path.includes("paths.json") ? PATHS : ACTION);
const statusesOf = (gh: { posts: { path: string; body: Record<string, unknown> }[] }) =>
    gh.posts
        .filter((p) => p.path.includes("/statuses/"))
        .map((p) => `${String(p.body.context)}=${String(p.body.state)}`);
const dispatchesOf = (gh: { posts: { path: string; body: Record<string, unknown> }[] }) =>
    gh.posts.filter((p) => p.path.endsWith("/dispatches"));

test("fingerprintOf hashes what compute-e2e-build-fingerprint's printf hashes, without the tree's trailing newlines", () => {
    const tree = "100644 blob 1111\tapp/a.ts\n100644 blob 2222\tios/b.m\n\n";
    const expected = createHash("sha256")
        .update("cache-version=1\n100644 blob 1111\tapp/a.ts\n100644 blob 2222\tios/b.m\n")
        .digest("hex");
    assert.equal(fingerprintOf("1", tree), expected);
});

test("cacheVersionOf and pathsFor read the commit's files as data, and refuse what they cannot use", () => {
    assert.equal(cacheVersionOf(ACTION), "1");
    assert.equal(cacheVersionOf("CACHE_VERSION: '$(id)'"), undefined);
    assert.deepEqual(pathsFor(PATHS, "ios"), ["app/", "ios/"]);
    assert.throws(() => pathsFor(JSON.stringify({ fingerprintShared: ["app/"], fingerprintByPlatform: {} }), "ios"));
    assert.throws(() =>
        pathsFor(JSON.stringify({ fingerprintShared: [1], fingerprintByPlatform: { ios: [] } }), "ios"),
    );
});

test("buildsFor groups the lanes by the build they share, in build order", () => {
    assert.deepEqual(buildsFor("maestro-android,detox-ipad,detox-ios"), [
        { target: "ios", lanes: ["detox-ipad", "detox-ios"] },
        { target: "android-maestro", lanes: ["maestro-android"] },
    ]);
});

const fingerprintEnv = (over: Env = {}): Env => ({
    REPO,
    SHA,
    PR: "4",
    REF: "main",
    LANES: "detox-ios,detox-android",
    FORK: "false",
    ...over,
});

test("fingerprints computes each needed build's fingerprint for its lookup job, and none for the others", async () => {
    const git: Git = { lsTrees: async (_r, _s, sets) => sets.map((set) => `100644 blob 1\t${set.join(",")}\n`) };
    const iosFp = fingerprintOf("1", "100644 blob 1\tapp/,ios/\n");
    const androidFp = fingerprintOf("1", "100644 blob 1\tapp/,android/\n");
    const out = io();
    await fingerprints(fingerprintEnv(), client({ text: files }), out, git);
    assert.equal(out.outputs["fingerprint-ios"], iosFp);
    assert.equal(out.outputs["fingerprint-android-detox"], androidFp);
    assert.equal(out.outputs["fingerprint-android-maestro"], "");
    assert.deepEqual(JSON.parse(out.outputs.fingerprints), { ios: iosFp, "android-detox": androidFp });
});

test("fingerprints gives none for a fork or when git fails, so every build runs", async () => {
    const broken: Git = {
        lsTrees: async () => {
            throw new Error("fetch failed");
        },
    };
    const fork = io();
    await fingerprints(fingerprintEnv({ FORK: "true" }), client({}), fork, broken);
    assert.equal(fork.outputs.fingerprints, "{}");
    assert.equal(fork.outputs["fingerprint-ios"], "");

    const out = io();
    await fingerprints(fingerprintEnv(), client({ text: files }), out, broken);
    assert.equal(out.outputs.fingerprints, "{}");
    assert.match(out.logs.join("\n"), /fetch failed/);
});

const FP = "c".repeat(64);
const needs = (lookups: Record<string, unknown>, fingerprintsOut: Record<string, string> = { "fingerprint-ios": FP }) =>
    JSON.stringify({ gate: { result: "success", outputs: fingerprintsOut }, ...lookups });
const lookupOutputs = (over: Record<string, string> = {}) => ({
    result: "success",
    outputs: {
        outcome: "success",
        hit: "true",
        scope: "pr-4",
        key: `mobile/pr-4/ios-simulator-build/${FP}.tar.gz`,
        ...over,
    },
});

test("lookupsFrom is a hit only for a successful lookup of this build's own key", () => {
    const state = (lookup: unknown) =>
        lookupsFrom(needs({ "lookup-ios-simulator-build": lookup })).ios?.state ?? "unset";
    assert.deepEqual(lookupsFrom(needs({ "lookup-ios-simulator-build": lookupOutputs() })).ios, {
        state: "hit",
        fingerprint: FP,
        scope: "pr-4",
    });
    assert.equal(state(lookupOutputs({ hit: "false", key: "" })), "miss");
    assert.equal(state({ ...lookupOutputs(), result: "failure" }), "failed");
    assert.equal(state(lookupOutputs({ outcome: "failure", hit: "", key: "" })), "failed");
    assert.equal(state(lookupOutputs({ key: `mobile/pr-4/ios-simulator-build/${"d".repeat(64)}.tar.gz` })), "failed");
    assert.equal(state(lookupOutputs({ scope: "../x" })), "failed");
    assert.equal(state({ result: "skipped", outputs: {} }), "none");
    assert.equal(state(undefined), "none");
});

test("lookupsFrom has no lookup for a build without a fingerprint, or from a context it cannot read", () => {
    const lookups = needs({ "lookup-ios-simulator-build": lookupOutputs() }, {});
    assert.deepEqual(lookupsFrom(lookups).ios, { state: "none" });
    assert.deepEqual(lookupsFrom("not json"), {});
    assert.deepEqual(lookupsFrom("")["android-detox"] ?? { state: "none" }, { state: "none" });
});

test("saveText says whether a build was saved, already cached or why not, with a scope and a short fingerprint", () => {
    const base: Env = {
        REF: "main",
        FORK: "false",
        SAVE_STAGE: "success",
        SAVE_RESULT: "success",
        SAVE_OUTCOME: "success",
    };
    const text = (over: Env = {}) => saveText({ ...base, ...over }, FP);
    assert.equal(text({ SAVED: "true", SAVE_SCOPE: "pr-4" }), "saved to cache (pr-4, cccccccccccc)");
    assert.equal(
        text({ SAVED: "false", SAVE_REASON: "exists", SAVE_SCOPE: "main" }),
        "already cached (main, cccccccccccc)",
    );
    assert.equal(
        text({ SAVED: "false", SAVE_REASON: "no-scope: the pull request's head is not the built commit" }),
        "cache save skipped: no cache scope for this commit",
    );
    assert.equal(
        text({ SAVED: "false", SAVE_REASON: "manifest: a file is missing" }),
        "cache save skipped: files do not match the manifest",
    );
    assert.equal(
        text({ SAVED: "false", SAVE_REASON: "AccessDenied: not authorized to perform s3:PutObject" }),
        "cache save failed",
    );
    assert.equal(text({ SAVED: "false", SAVE_REASON: "" }), "cache save failed");
    assert.equal(text({ SAVE_OUTCOME: "failure" }), "cache save failed");
    assert.equal(text({ SAVE_RESULT: "failure" }), "cache save failed");
    assert.equal(
        text({ SAVE_STAGE: "failure", SAVE_RESULT: "skipped" }),
        "cache save skipped: the build's files could not be staged",
    );
    assert.equal(text({ FORK: "true", SAVE_STAGE: "skipped", SAVE_RESULT: "skipped" }), "cache save skipped: fork");
    assert.equal(
        text({ REF: "feature", SAVE_STAGE: "skipped", SAVE_RESULT: "skipped" }),
        "cache save skipped: untrusted ref",
    );
    assert.equal(saveText({ REF: "main" }, FP), undefined);
});

const pull = (over: Record<string, unknown> = {}) => ({
    number: 4,
    state: "open",
    head: { sha: SHA, ref: "branch", repo: { full_name: REPO } },
    base: { ref: "main" },
    ...over,
});

const startEnv = (over: Env = {}): Env => ({
    REF: "main",
    SHA,
    PR: "4",
    LANES: "detox-ios,detox-ipad,detox-android",
    ACCOUNT: "prod",
    CHANNEL: "v1",
    SERVER: "master",
    IMAGE: "",
    GH_REPO: REPO,
    BUILD_DISPATCH: "true",
    URL: "https://example.test/dispatch",
    ...over,
});

test("start with build dispatch reports a cached build and starts its lanes, and dispatches the other build", async () => {
    const fp = "c".repeat(64);
    const gh = client({
        json: (path) =>
            path.endsWith("/pulls/4")
                ? pull()
                : path.includes("e2e-test-ci.yml/runs") && path.includes("in_progress")
                  ? {
                        workflow_runs: [
                            { id: 7, display_title: `E2E Tests · PR #4 · ${OLD} · detox-android` },
                            { id: 8, display_title: `E2E Tests · PR #4 · ${SHA} · detox-ios` },
                            { id: 9, display_title: `E2E Tests · PR #44 · ${OLD} · detox-ios` },
                        ],
                    }
                  : { workflow_runs: [] },
    });
    const hit = {
        result: "success",
        outputs: {
            outcome: "success",
            hit: "true",
            scope: "main",
            key: `mobile/main/ios-simulator-build/${fp}.tar.gz`,
        },
    };
    await start(startEnv({ NEEDS: needs({ "lookup-ios-simulator-build": hit }, { "fingerprint-ios": fp }) }), gh, io());

    assert.deepEqual(
        gh.posts.filter((p) => p.path.endsWith("/cancel")).map((p) => p.path),
        [`/repos/mattermost/mattermost-mobile/actions/runs/7/cancel`],
    );
    assert.deepEqual(statusesOf(gh), [
        "e2e-test/ios-simulator-build=pending",
        "e2e-test/android-debug-build=pending",
        "e2e-test/detox-android=pending",
    ]);
    const [lanes, build] = dispatchesOf(gh);
    assert.match(lanes.path, /e2e-test-ci\.yml\/dispatches$/);
    assert.deepEqual((lanes.body.inputs as Record<string, string>).lanes, "detox-ios,detox-ipad");
    assert.equal((lanes.body.inputs as Record<string, string>).build_fingerprint, fp);
    assert.match(build.path, /e2e-test-app-build\.yml\/dispatches$/);
    assert.deepEqual(build.body.inputs, {
        commit_sha: SHA,
        lanes: "detox-android",
        e2e_test_stack_account: "prod",
        e2e_test_stack_channel: "v1",
        e2e_test_stack_server: "master",
        pr_number: "4",
        target: "android-detox",
    });
    assert.equal(dispatchesOf(gh).length, 2);
});

test("start cancels a stale run even when its run-name kept an uppercase commit SHA", async () => {
    const gh = client({
        json: (path) =>
            path.endsWith("/pulls/4")
                ? pull()
                : path.includes("e2e-test-app-build.yml/runs") && path.includes("queued")
                  ? {
                        workflow_runs: [
                            { id: 5, display_title: `E2E Tests - App Build · ios · PR #4 · ${OLD.toUpperCase()}` },
                        ],
                    }
                  : { workflow_runs: [] },
    });
    await start(startEnv(), gh, io());
    assert.deepEqual(
        gh.posts.filter((p) => p.path.endsWith("/cancel")).map((p) => p.path),
        [`/repos/mattermost/mattermost-mobile/actions/runs/5/cancel`],
    );
});

test("start cancels and dispatches nothing once the pull request has moved past the commit", async () => {
    const gh = client({
        json: (path) =>
            path.endsWith("/pulls/4")
                ? pull({ head: { sha: OLD, repo: { full_name: REPO } } })
                : { workflow_runs: [{ id: 7, display_title: `E2E Tests · PR #4 · ${OLD} · detox-ios` }] },
    });
    const out = io();
    await start(startEnv(), gh, out);
    assert.deepEqual(gh.posts, []);
});

test("start settles a build whose dispatch fails, still starts the others, then fails", async () => {
    const gh = client({
        json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }),
        post: (path) => {
            if (path.endsWith("e2e-test-app-build.yml/dispatches") && dispatchCount++ === 0)
                throw new GitHubError(422, "dispatch refused");
        },
    });
    let dispatchCount = 0;
    const out = io();
    await assert.rejects(start(startEnv({ LANES: "detox-ios,detox-android" }), gh, out), Halt);
    assert.deepEqual(statusesOf(gh), [
        "e2e-test/ios-simulator-build=pending",
        "e2e-test/detox-ios=pending",
        "e2e-test/ios-simulator-build=error",
        "e2e-test/detox-ios=error",
        "e2e-test/android-debug-build=pending",
        "e2e-test/detox-android=pending",
    ]);
    assert.equal(
        gh.posts.find((p) => p.body.context === "e2e-test/detox-ios" && p.body.state === "error")?.body.description,
        laneText("detox-ios", "not run: e2e-test-app-build.yml could not be dispatched"),
    );
    assert.deepEqual(
        dispatchesOf(gh).map((p) => (p.body.inputs as Record<string, string>).target),
        ["android-detox"],
    );
    assert.match(out.errors.join("\n"), /not every build started or was reported: e2e-test\/ios-simulator-build/);
});

test("start stops cancelling, and starts nothing, once the pull request moves while it cancels", async () => {
    const NEW = "d".repeat(40);
    const heads = [SHA, NEW];
    const gh = client({
        json: (path) =>
            path.endsWith("/pulls/4")
                ? pull({ head: { sha: heads.shift() ?? NEW, repo: { full_name: REPO } } })
                : path.includes("e2e-test-ci.yml/runs") && path.includes("queued")
                  ? { workflow_runs: [{ id: 11, display_title: `E2E Tests · PR #4 · ${NEW} · detox-ios` }] }
                  : { workflow_runs: [] },
    });
    await start(startEnv(), gh, io());
    assert.deepEqual(gh.posts, []);
});

test("start keeps going when a settlement status cannot be written, and fails at the end", async () => {
    let refusedError = false;
    const gh = client({
        json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }),
        post: (path) => {
            if (path.endsWith("e2e-test-app-build.yml/dispatches") && dispatchCount++ === 0)
                throw new GitHubError(422, "dispatch refused");
            if (path.includes("/statuses/") && dispatchCount === 1 && !refusedError) {
                refusedError = true;
                throw new GitHubError(503, "unavailable");
            }
        },
    });
    let dispatchCount = 0;
    const out = io();
    await assert.rejects(start(startEnv({ LANES: "detox-ios,detox-android" }), gh, out), Halt);
    assert.deepEqual(statusesOf(gh), [
        "e2e-test/ios-simulator-build=pending",
        "e2e-test/detox-ios=pending",
        "e2e-test/detox-ios=error",
        "e2e-test/android-debug-build=pending",
        "e2e-test/detox-android=pending",
    ]);
    assert.deepEqual(
        dispatchesOf(gh).map((p) => (p.body.inputs as Record<string, string>).target),
        ["android-detox"],
    );
    assert.match(out.errors.join("\n"), /e2e-test\/ios-simulator-build: could not post error: unavailable/);
    assert.match(
        out.errors.join("\n"),
        /not every build started or was reported: .*ios-simulator-build \(error status\)/,
    );
});

test("start settles a dispatch that got no response without sending it again, and starts the others", async () => {
    const sent: string[] = [];
    const gh = client({
        json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }),
        post: (path) => {
            if (!path.endsWith("/dispatches")) return;
            sent.push(path);
            if (sent.length === 1) throw new TypeError("fetch failed");
        },
    });
    const out = io();
    await assert.rejects(start(startEnv({ LANES: "detox-ios,detox-android" }), gh, out), Halt);
    assert.equal(sent.length, 2);
    assert.match(sent[1], /e2e-test-app-build\.yml\/dispatches$/);
    assert.equal((dispatchesOf(gh)[0].body.inputs as Record<string, string>).target, "android-detox");
    assert.equal(
        gh.posts.find((p) => p.body.context === "e2e-test/ios-simulator-build" && p.body.state === "error")?.body
            .description,
        "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso: e2e-test-app-build.yml dispatch got no response, not retried",
    );
    assert.ok(statusesOf(gh).includes("e2e-test/detox-ios=error"));
});

test("start keeps a lane waiver when a build dispatch fails, and still reports the build", async () => {
    const gh = client({
        json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }),
        pages: () => [{ name: "E2E/Override" }],
        post: (path) => {
            if (path.endsWith("e2e-test-app-build.yml/dispatches")) throw new GitHubError(422, "dispatch refused");
        },
    });
    await assert.rejects(start(startEnv({ LANES: "detox-ios" }), gh, io()), Halt);
    const build = gh.posts.find((p) => p.body.context === "e2e-test/ios-simulator-build" && p.body.state === "error");
    const lane = gh.posts.find((p) => p.body.context === "e2e-test/detox-ios" && p.body.state === "success");
    assert.ok(build);
    assert.match(String(lane?.body.description), /e2e overridden$/);
});

test("start keeps a lane waiver when the lane is waiting for its build", async () => {
    const gh = client({
        json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }),
        pages: () => [{ name: "E2E/Override" }],
    });
    await start(startEnv({ LANES: "detox-ios", NEEDS: needs({}) }), gh, io());
    const build = gh.posts.find((p) => p.body.context === "e2e-test/ios-simulator-build");
    const lane = gh.posts.find((p) => p.body.context === "e2e-test/detox-ios");
    assert.equal(build?.body.state, "pending");
    assert.equal(lane?.body.state, "success");
    assert.match(String(lane?.body.description), /waiting for e2e-test\/ios-simulator-build/);
    assert.match(String(lane?.body.description), /e2e overridden$/);
    assert.match(dispatchesOf(gh)[0].path, /e2e-test-app-build\.yml/);
});

test("start builds, and says why in the status, when the lookup missed, failed or was not made", async () => {
    const cases: [string, Record<string, unknown>, RegExp][] = [
        [
            "a miss",
            { "lookup-ios-simulator-build": lookupOutputs({ hit: "false", key: "" }) },
            /: queued, not in the build cache$/,
        ],
        [
            "a failed lookup",
            { "lookup-ios-simulator-build": { result: "failure", outputs: {} } },
            /: queued, build cache lookup failed$/,
        ],
        ["no lookup", {}, /: queued$/],
    ];
    for (const [what, lookups, want] of cases) {
        const gh = client({ json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }) });
        await start(startEnv({ LANES: "detox-ios", NEEDS: needs(lookups) }), gh, io());
        assert.match(dispatchesOf(gh)[0].path, /e2e-test-app-build\.yml/, what);
        const queued = gh.posts.find((p) => p.body.context === "e2e-test/ios-simulator-build");
        assert.match(String(queued?.body.description), want, what);
        assert.ok(String(queued?.body.description).length <= 140, what);
    }
});

test("start's status says a cached build is being restored, with its scope and fingerprint", async () => {
    const gh = client({ json: (path) => (path.endsWith("/pulls/4") ? pull() : { workflow_runs: [] }) });
    await start(
        startEnv({ LANES: "detox-ios", NEEDS: needs({ "lookup-ios-simulator-build": lookupOutputs() }) }),
        gh,
        io(),
    );
    assert.equal(
        gh.posts.find((p) => p.body.context === "e2e-test/ios-simulator-build")?.body.description,
        "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso: restoring from cache (pr-4, cccccccccccc)",
    );
    assert.match(dispatchesOf(gh)[0].path, /e2e-test-ci\.yml/);
});

const buildEnv = (over: Env = {}): Env => ({
    REPO,
    REF: "main",
    RUN_SHA: OLD,
    SHA,
    PR: "4",
    TARGET: "ios",
    LANES: "detox-ios,maestro-ios",
    URL: "https://example.test/build",
    ...over,
});

test("build-start posts the pending build status for a pull request's commit", async () => {
    const gh = client({ json: () => pull(), pages: () => [{ sha: SHA }] });
    const out = io();
    await buildStart(buildEnv(), gh, out);
    assert.deepEqual(statusesOf(gh), ["e2e-test/ios-simulator-build=pending"]);
    assert.equal(out.outputs.fork, "false");
});

test("build-start still outputs commit-sha and fork when posting the pending status fails", async () => {
    const gh = client({
        json: () => pull(),
        pages: () => [{ sha: SHA }],
        post: (path) => {
            if (path.includes("/statuses/")) throw new GitHubError(503, "unavailable");
        },
    });
    const out = io();
    await buildStart(buildEnv(), gh, out);
    assert.equal(out.outputs["commit-sha"], SHA);
    assert.equal(out.outputs.fork, "false");
    assert.match(out.errors.join("\n"), /e2e-test\/ios-simulator-build: could not post pending: unavailable/);
});

test("build-start refuses lanes of another build, a commit outside the pull request and Maestro on a fork", async () => {
    const cases: [Env, Gh, RegExp][] = [
        [buildEnv({ LANES: "detox-android" }), client({}), /not all served by the ios build/],
        [buildEnv(), client({ json: () => pull(), pages: () => [{ sha: OLD }] }), /not a commit of pull request 4/],
        [
            buildEnv(),
            client({
                json: () => pull({ head: { sha: SHA, ref: "b", repo: { full_name: "someone/fork" } } }),
                pages: () => [{ sha: SHA }],
            }),
            /Maestro lanes do not run a fork/,
        ],
        [buildEnv({ REF: "feature" }), client({}), /runs only from main/],
    ];
    for (const [env, gh, reason] of cases) {
        const out = io();
        await assert.rejects(
            () => buildStart(env, gh, out),
            (e: unknown) => e instanceof Halt && e.code === 1,
        );
        assert.match(out.errors.join("\n"), reason);
    }
});

const jobs = (conclusion: string, failedStep?: string) => ({
    jobs: [
        {
            name: "Build / Compute build fingerprint",
            conclusion: "success",
            html_url: "https://example.test/job/1",
            steps: [],
        },
        {
            name: "Build / build-android-apk",
            conclusion,
            html_url: "https://example.test/job/2",
            created_at: "2026-11-29T10:00:00Z",
            started_at: "2026-11-29T10:02:00Z",
            completed_at: "2026-11-29T10:27:00Z",
            steps: [
                { name: "Checkout Repository", conclusion: "success" },
                { name: failedStep ?? "Detox build", conclusion: failedStep ? "failure" : "success" },
            ],
        },
    ],
});

const finalizeEnv = (over: Env = {}): Env => ({
    MODE: "dispatch",
    REPO,
    REF: "main",
    RUN_ID: "123",
    RUN_ATTEMPT: "1",
    SERVER_URL: "https://github.com",
    WORKFLOW_REF: `${REPO}/.github/workflows/e2e-test-app-build.yml@refs/heads/main`,
    TARGET: "android-detox",
    RESULT: "success",
    JOB_PREFIX: "Build",
    SHA,
    PR: "4",
    FORK: "false",
    LANES: "detox-android",
    ACCOUNT: "prod",
    CHANNEL: "v1",
    SERVER: "master",
    IMAGE: "",
    FINGERPRINT: "d".repeat(64),
    CACHE_HIT: "false",
    ...over,
});

test("finalize posts the build's status, writes its manifest and dispatches its lanes with the build run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "finalize-"));
    const manifest = join(dir, "manifests", "android-detox", "e2e-build-manifest.json");
    const gh = client({ json: (path) => (path.includes("/jobs") ? jobs("success") : pull()) });
    await finalize(finalizeEnv({ MANIFEST: manifest }), gh, io());

    const status = gh.posts.find((p) => p.path.includes("/statuses/"));
    assert.equal(status?.body.context, "e2e-test/android-debug-build");
    assert.equal(status?.body.state, "success");
    assert.equal(
        status?.body.description,
        "Android Detox debug APKs for detox-android, detox-android-sso: built in 25m (cache miss)",
    );
    assert.equal(status?.body.target_url, "https://example.test/job/2?status_run_id=123&status_run_attempt=1");
    const [dispatch] = dispatchesOf(gh);
    assert.match(dispatch.path, /e2e-test-ci\.yml\/dispatches$/);
    assert.equal((dispatch.body.inputs as Record<string, string>).build_run_id, "123");
    assert.equal((dispatch.body.inputs as Record<string, string>).lanes, "detox-android");

    const written = JSON.parse(await readFile(manifest, "utf8")) as Record<string, unknown>;
    assert.equal(written.artifact, "android-build-files-123");
    assert.equal(written.workflow, `${REPO}/.github/workflows/e2e-test-app-build.yml`);
    assert.equal(written.commit_sha, SHA);
    assert.equal(written.duration_seconds, 1500);
    assert.equal(written.queue_seconds, 120);
    assert.equal(written.fork, false);
});

test("finalize still dispatches the lanes when posting the build's own status fails", async () => {
    const gh = client({
        json: (path) => (path.includes("/jobs") ? jobs("success") : pull()),
        post: (path) => {
            if (path.includes("/statuses/")) throw new GitHubError(503, "unavailable");
        },
    });
    const out = io();
    await finalize(finalizeEnv(), gh, out);
    assert.deepEqual(statusesOf(gh), []);
    const [dispatch] = dispatchesOf(gh);
    assert.match(dispatch.path, /e2e-test-ci\.yml\/dispatches$/);
    assert.equal((dispatch.body.inputs as Record<string, string>).build_run_id, "123");
    assert.match(out.errors.join("\n"), /e2e-test\/android-debug-build: could not post success: unavailable/);
});

test("finalize settles the lanes and fails when GitHub refuses the post-build lane dispatch", async () => {
    const gh = client({
        json: (path) => (path.includes("/jobs") ? jobs("success") : pull()),
        post: (path) => {
            if (path.endsWith("/dispatches")) throw new GitHubError(422, "refused");
        },
    });
    const out = io();
    await assert.rejects(finalize(finalizeEnv(), gh, out), Halt);
    assert.deepEqual(statusesOf(gh), ["e2e-test/android-debug-build=success", "e2e-test/detox-android=error"]);
    assert.equal(
        gh.posts.at(-1)?.body.description,
        laneText("detox-android", "not run: e2e-test-ci.yml could not be dispatched"),
    );
});

test("finalize settles the lanes and fails when the post-build lane dispatch gets no response", async () => {
    const gh = client({
        json: (path) => (path.includes("/jobs") ? jobs("success") : pull()),
        post: (path) => {
            if (path.endsWith("/dispatches")) throw new TypeError("fetch failed");
        },
    });
    const out = io();
    await assert.rejects(finalize(finalizeEnv(), gh, out), Halt);
    assert.equal(
        gh.posts.at(-1)?.body.description,
        laneText("detox-android", "not run: e2e-test-ci.yml dispatch got no response, not retried"),
    );
});

test("finalize's status says the build was saved to the cache, or why it was not", async () => {
    const gh = client({ json: (path) => (path.includes("/jobs") ? jobs("success") : pull()) });
    const saved = {
        SAVE_STAGE: "success",
        SAVE_RESULT: "success",
        SAVE_OUTCOME: "success",
        SAVED: "true",
        SAVE_SCOPE: "pr-4",
    };
    await finalize(finalizeEnv(saved), gh, io());
    assert.equal(
        gh.posts[0].body.description,
        "Android Detox debug APKs for detox-android, detox-android-sso: built in 25m, saved to cache (pr-4, dddddddddddd)",
    );
    const skipped = client({ json: (path) => (path.includes("/jobs") ? jobs("success") : pull()) });
    await finalize(finalizeEnv({ SAVE_STAGE: "skipped", SAVE_RESULT: "skipped", FORK: "true" }), skipped, io());
    assert.equal(
        skipped.posts[0].body.description,
        "Android Detox debug APKs for detox-android, detox-android-sso: built in 25m, cache save skipped: fork",
    );
    for (const description of [gh.posts[0].body.description, skipped.posts[0].body.description])
        assert.ok(String(description).length <= 140);
});

test("finalize attempts every lane's not-run status, even when an earlier one fails", async () => {
    let statusCalls = 0;
    const gh = client({
        json: () => ({ jobs: [] }),
        post: (path) => {
            if (!path.includes("/statuses/")) return;
            statusCalls++;
            // 1st call: the build's own failure status. 2nd: detox-ios (fails). 3rd: detox-ipad must still be attempted.
            if (statusCalls === 2) throw new GitHubError(503, "unavailable");
        },
    });
    const out = io();
    await finalize(finalizeEnv({ TARGET: "ios", LANES: "detox-ios,detox-ipad", RESULT: "failure" }), gh, out);
    assert.deepEqual(statusesOf(gh), ["e2e-test/ios-simulator-build=failure", "e2e-test/detox-ipad=error"]);
    assert.match(out.errors.join("\n"), /e2e-test\/detox-ios: could not post error: unavailable/);
});

test("finalize marks the lanes not run when the build failed, naming the failed step", async () => {
    const gh = client({ json: () => jobs("failure", "Detox build") });
    await finalize(finalizeEnv({ RESULT: "failure" }), gh, io());
    assert.deepEqual(statusesOf(gh), ["e2e-test/android-debug-build=failure", "e2e-test/detox-android=error"]);
    assert.equal(
        gh.posts[0].body.description,
        "Android Detox debug APKs for detox-android, detox-android-sso: failed at Detox build after 25m",
    );
    assert.equal(
        gh.posts[1].body.description,
        laneText("detox-android", "not run: e2e-test/android-debug-build failed"),
    );
    assert.equal(
        gh.posts[1].body.target_url,
        `https://test-io.test.mattermost.com/reports/mattermost-mobile/pr-4/${SHA.slice(0, 7)}/detox-android?gh_run_id=123&gh_run_attempt=1`,
    );
    assert.equal(gh.posts[1].body.state, "error");
});

test("finalize keeps a lane waiver when the build fails after E2E/Override, and still reports the build", async () => {
    const gh = client({
        json: () => jobs("failure", "Detox build"),
        pages: () => [{ name: "E2E/Override" }],
    });
    await finalize(finalizeEnv({ RESULT: "failure" }), gh, io());
    assert.equal(gh.posts[0].body.context, "e2e-test/android-debug-build");
    assert.equal(gh.posts[0].body.state, "failure");
    assert.equal(gh.posts[1].body.context, "e2e-test/detox-android");
    assert.equal(gh.posts[1].body.state, "success");
    assert.match(String(gh.posts[1].body.description), /e2e overridden$/);
    assert.equal(dispatchesOf(gh).length, 0);
});

test("finalize still posts lane errors when the override label cannot be read", async () => {
    const out = io();
    const gh = client({
        json: () => jobs("failure", "Detox build"),
        pages: () => {
            throw new TypeError("fetch failed");
        },
    });
    await finalize(finalizeEnv({ RESULT: "failure" }), gh, out);
    assert.equal(gh.posts[0].body.state, "failure");
    assert.equal(gh.posts[1].body.state, "error");
    assert.match(out.logs.join("\n"), /could not read labels/);
});

test("finalize does not start lanes for a commit the pull request moved past", async () => {
    const gh = client({
        json: (path) =>
            path.includes("/jobs") ? jobs("success") : pull({ head: { sha: OLD, repo: { full_name: REPO } } }),
    });
    await finalize(finalizeEnv(), gh, io());
    assert.deepEqual(statusesOf(gh), ["e2e-test/android-debug-build=success", "e2e-test/detox-android=error"]);
    assert.match(String(gh.posts[1].body.description), /not run: PR #4 moved to bbbbbbb/);
    assert.equal(dispatchesOf(gh).length, 0);
});

test("finalize inline only posts the status, and a restore posts success only once the build is restored", async () => {
    const inline = client({ json: () => jobs("success") });
    await finalize(finalizeEnv({ MODE: "inline", JOB_PREFIX: "Build Android Detox APKs" }), inline, io());
    assert.deepEqual(statusesOf(inline), ["e2e-test/android-debug-build=success"]);
    assert.equal(
        inline.posts[0].body.target_url,
        "https://github.com/mattermost/mattermost-mobile/actions/runs/123?status_run_id=123&status_run_attempt=1",
    );
    assert.equal(dispatchesOf(inline).length, 0);

    const restore = client({});
    await finalize(finalizeEnv({ MODE: "restore", CACHE_HIT: "true" }), restore, io());
    assert.deepEqual(statusesOf(restore), ["e2e-test/android-debug-build=success"]);
    assert.equal(
        restore.posts[0].body.description,
        "Android Detox debug APKs for detox-android, detox-android-sso: restored from cache (dddddddddddd)",
    );
    const scoped = client({});
    await finalize(finalizeEnv({ MODE: "restore", CACHE_HIT: "true", CACHE_SCOPE: "main" }), scoped, io());
    assert.equal(
        scoped.posts[0].body.description,
        "Android Detox debug APKs for detox-android, detox-android-sso: restored from cache (main, dddddddddddd)",
    );
    assert.equal(dispatchesOf(restore).length, 0);

    const failed = client({});
    await finalize(finalizeEnv({ MODE: "restore", CACHE_HIT: "true", RESULT: "failure" }), failed, io());
    assert.equal(failed.posts.length, 0);
});

const fallbackEnv = (over: Env = {}): Env => ({
    REPO,
    REF: "main",
    SHA,
    PR: "4",
    TARGET: "ios",
    LANES: "detox-ios,detox-ipad",
    ACCOUNT: "prod",
    CHANNEL: "v1",
    SERVER: "master",
    IMAGE: "",
    URL: "https://example.test/lanes",
    ...over,
});

test("restore-fallback starts the app build when the cached build could not be restored", async () => {
    const gh = client({ json: () => pull() });
    const out = io();
    await restoreFallback(fallbackEnv(), gh, out);
    assert.deepEqual(statusesOf(gh), [
        "e2e-test/ios-simulator-build=pending",
        "e2e-test/detox-ios=pending",
        "e2e-test/detox-ipad=pending",
    ]);
    assert.equal(
        gh.posts[0].body.description,
        "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso: the cached build could not be restored; rebuilding",
    );
    const [build] = dispatchesOf(gh);
    assert.match(build.path, /e2e-test-app-build\.yml\/dispatches$/);
    assert.equal((build.body.inputs as Record<string, string>).target, "ios");
    assert.equal((build.body.inputs as Record<string, string>).lanes, "detox-ios,detox-ipad");
    assert.equal("build_fingerprint" in (build.body.inputs as Record<string, string>), false);
    assert.equal(out.outputs.rebuilding, "true");
});

test("restore-fallback still dispatches the replacement build when a progress status fails", async () => {
    let statusCalls = 0;
    const gh = client({
        json: () => pull(),
        post: (path) => {
            if (!path.includes("/statuses/")) return;
            statusCalls++;
            // 1st call: the build's own "rebuilding" pending write. It must not keep the lane writes or the
            // replacement dispatch from being attempted below.
            if (statusCalls === 1) throw new GitHubError(503, "unavailable");
        },
    });
    const out = io();
    await restoreFallback(fallbackEnv(), gh, out);
    assert.deepEqual(statusesOf(gh), ["e2e-test/detox-ios=pending", "e2e-test/detox-ipad=pending"]);
    const [build] = dispatchesOf(gh);
    assert.match(build.path, /e2e-test-app-build\.yml\/dispatches$/);
    assert.equal(out.outputs.rebuilding, "true");
    assert.match(out.errors.join("\n"), /e2e-test\/ios-simulator-build: could not post pending: unavailable/);
});

test("restore-fallback keeps a lane waiver instead of replacing it with pending", async () => {
    const gh = client({
        json: () => pull(),
        pages: () => [{ name: "E2E/Override" }],
    });
    await restoreFallback(fallbackEnv(), gh, io());
    assert.equal(gh.posts[0].body.context, "e2e-test/ios-simulator-build");
    assert.equal(gh.posts[0].body.state, "pending");
    assert.equal(gh.posts[1].body.state, "success");
    assert.equal(gh.posts[2].body.state, "success");
    assert.match(String(gh.posts[1].body.description), /e2e overridden$/);
    assert.equal(dispatchesOf(gh).length, 1);
});

test("restore-fallback starts nothing for a pull request that moved on, or when the dispatch is refused", async () => {
    const moved = client({ json: () => pull({ head: { sha: OLD, repo: { full_name: REPO } } }) });
    const movedOut = io();
    await restoreFallback(fallbackEnv(), moved, movedOut);
    assert.deepEqual(statusesOf(moved), ["e2e-test/ios-simulator-build=error"]);
    assert.equal(dispatchesOf(moved).length, 0);
    assert.equal(movedOut.outputs.rebuilding, "false");

    const refused = client({
        json: () => pull(),
        post: (path) => {
            if (path.endsWith("/dispatches")) throw new GitHubError(422, "no");
        },
    });
    const refusedOut = io();
    await restoreFallback(fallbackEnv(), refused, refusedOut);
    assert.equal(statusesOf(refused).at(-1), "e2e-test/ios-simulator-build=error");
    assert.match(
        String(refused.posts.at(-1)?.body.description),
        /the cached build could not be restored, and e2e-test-app-build\.yml/,
    );
    assert.equal(refusedOut.outputs.rebuilding, "false");

    const noResponse = client({
        json: () => pull(),
        post: (path) => {
            if (path.endsWith("/dispatches")) throw new TypeError("fetch failed");
        },
    });
    const noResponseOut = io();
    await restoreFallback(fallbackEnv(), noResponse, noResponseOut);
    assert.equal(statusesOf(noResponse).at(-1), "e2e-test/ios-simulator-build=error");
    assert.match(
        String(noResponse.posts.at(-1)?.body.description),
        /the cached build could not be restored, and e2e-test-app-build\.yml dispatch got no/,
    );
    assert.equal(noResponseOut.outputs.rebuilding, "false");
});

test("finalize still reports the build when the jobs cannot be read", async () => {
    const gh = client({
        json: (path) => {
            if (path.includes("/jobs")) throw new GitHubError(500, "boom");
            return pull();
        },
    });
    await finalize(finalizeEnv({ RESULT: "cancelled" }), gh, io());
    assert.deepEqual(statusesOf(gh), ["e2e-test/android-debug-build=error", "e2e-test/detox-android=error"]);
    assert.match(String(gh.posts[1].body.description), /was cancelled/);
});

test("finalize still dispatches the lanes when the jobs read gets no response at all", async () => {
    const gh = client({
        json: (path) => {
            if (path.includes("/jobs")) throw new TypeError("fetch failed");
            return pull();
        },
    });
    await finalize(finalizeEnv(), gh, io());
    assert.deepEqual(statusesOf(gh), ["e2e-test/android-debug-build=success"]);
    const [dispatch] = dispatchesOf(gh);
    assert.match(dispatch.path, /e2e-test-ci\.yml\/dispatches$/);
});

test("buildDescription stays within a commit status description", () => {
    assert.equal(
        buildDescription("ios", "success", { duration: 24, cacheHit: true }),
        "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso: restored from cache in 24s",
    );
    assert.ok(buildDescription("ios", "failure", { cacheHit: false, step: "x".repeat(200) }).length <= 140);
});

test("lanes names each lane's status with the required check and each build's after its configuration", () => {
    const out = io();
    lanes(out);
    assert.deepEqual(JSON.parse(out.outputs.contexts), {
        "detox-ios": "e2e-test/detox-ios",
        "detox-ipad": "e2e-test/detox-ipad",
        "detox-android": "e2e-test/detox-android",
        "maestro-ios": "e2e-test/maestro-ios",
        "maestro-android": "e2e-test/maestro-android",
        "detox-ios-sso": "e2e-test/detox-ios-sso",
        "detox-android-sso": "e2e-test/detox-android-sso",
    });
    assert.deepEqual(JSON.parse(out.outputs.labels), {
        "detox-ios": "detox-ios, iPhone 17 Pro",
        "detox-ipad": "detox-ipad, iPad Pro 13-inch (M5)",
        "detox-android": "detox-android, Pixel 8 (API 35)",
        "maestro-ios": "maestro-ios, iPhone 17 Pro",
        "maestro-android": "maestro-android, Pixel 8 (API 35)",
        "detox-ios-sso": "detox-ios-sso, iPhone 17 Pro",
        "detox-android-sso": "detox-android-sso, Pixel 8 (API 35)",
    });
    for (const lane of LANES) {
        const longest = laneText(lane, "not run: e2e-test-app-build.yml dispatch got no response, not retried");
        assert.ok(longest.length <= 140, longest);
    }
    const devices = JSON.parse(out.outputs.devices) as Record<string, Record<string, string>>;
    assert.deepEqual(devices["detox-ipad"], {
        ios_device_name: "iPad Pro 13-inch (M5)",
        ios_device_os_name: "iOS 26.5",
    });
    assert.deepEqual(devices["maestro-android"], {
        android_avd_name: "detox_pixel_8",
        android_api_level: "35",
    });
    const builds = JSON.parse(out.outputs.builds) as Record<string, { context: string; name: string }>;
    assert.deepEqual(Object.fromEntries(Object.entries(builds).map(([target, build]) => [target, build.context])), {
        ios: "e2e-test/ios-simulator-build",
        "android-detox": "e2e-test/android-debug-build",
        "android-maestro": "e2e-test/android-release-build",
    });
    assert.equal(builds.ios.name, "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso");
});

test("each lane but the SSO lanes posts one required e2e-test/* context, and no build status is one of them", async () => {
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const { E2E_STATUS_CONTEXTS } = require("../../../../detox/utils/build-tsio-job-config.js") as {
        E2E_STATUS_CONTEXTS: string[];
    };
    const out = io();
    lanes(out);
    const contexts = JSON.parse(out.outputs.contexts) as Record<string, string>;
    const laneContexts = Object.entries(contexts)
        .filter(([lane]) => !isSsoLane(lane))
        .map(([, context]) => context);
    for (const lane of SSO_LANES) {
        assert.ok(!E2E_STATUS_CONTEXTS.includes(contexts[lane]), `${contexts[lane]} must not be a required check`);
    }
    const buildContexts = Object.values(JSON.parse(out.outputs.builds) as Record<string, { context: string }>).map(
        (b) => b.context,
    );
    assert.deepEqual([...laneContexts].sort(), [...E2E_STATUS_CONTEXTS].sort());
    assert.deepEqual(
        buildContexts.filter((context) => E2E_STATUS_CONTEXTS.includes(context)),
        [],
    );
});

test("build-refused marks the build and only its own lanes, and posts nothing without a commit", async () => {
    const gh = client({});
    await buildRefused(
        { REPO, SHA, TARGET: "ios", LANES: "detox-ipad,detox-android,bogus", URL: "https://example.test/run" },
        gh,
        io(),
    );
    assert.deepEqual(statusesOf(gh), ["e2e-test/ios-simulator-build=error", "e2e-test/detox-ipad=error"]);
    assert.equal(
        gh.posts[1].body.description,
        laneText("detox-ipad", "not run: e2e-test/ios-simulator-build did not start"),
    );

    const none = client({});
    await buildRefused({ REPO, SHA: "nope", TARGET: "ios", LANES: "detox-ios" }, none, io());
    assert.equal(none.posts.length, 0);
});

test("build-refused keeps a lane waiver and still reports the build", async () => {
    const gh = client({ pages: () => [{ name: "E2E/Override" }] });
    await buildRefused(
        { REPO, SHA, PR: "4", TARGET: "ios", LANES: "detox-ipad", URL: "https://example.test/run" },
        gh,
        io(),
    );
    assert.equal(gh.posts[0].body.context, "e2e-test/ios-simulator-build");
    assert.equal(gh.posts[0].body.state, "error");
    assert.equal(gh.posts[1].body.state, "success");
    assert.match(String(gh.posts[1].body.description), /e2e overridden$/);
    assert.match(String(gh.posts[1].body.description), /iPad Pro 13-inch \(M5\)/);
});

test("build-refused attempts each lane's status even when the build's own status write fails", async () => {
    const gh = client({
        post: (path) => {
            if (path.includes("/statuses/")) throw new GitHubError(503, "unavailable");
        },
    });
    const out = io();
    await buildRefused(
        { REPO, SHA, TARGET: "ios", LANES: "detox-ipad,detox-ios", URL: "https://example.test/run" },
        gh,
        out,
    );
    assert.deepEqual(statusesOf(gh), []);
    assert.match(out.errors.join("\n"), /e2e-test\/ios-simulator-build: could not post error: unavailable/);
    assert.match(out.errors.join("\n"), /e2e-test\/detox-ipad: could not post error: unavailable/);
    assert.match(out.errors.join("\n"), /e2e-test\/detox-ios: could not post error: unavailable/);
});

const sourceEnv = (over: Env = {}): Env => ({
    REPO,
    RUN_ID: "500",
    SHA,
    PR: "4",
    REF: "main",
    FORK: "false",
    LANES: JSON.stringify(["detox-android"]),
    BUILD_RUN_ID: "123",
    BUILD_FINGERPRINT: "",
    WAIT_SECONDS: "60",
    POLL_SECONDS: "15",
    ...over,
});

const buildRun = (over: Record<string, unknown> = {}) => ({
    path: ".github/workflows/e2e-test-app-build.yml",
    status: "completed",
    conclusion: "success",
    display_title: `E2E Tests - App Build · android-detox · PR #4 · ${SHA}`,
    repository: { full_name: REPO },
    ...over,
});

test("build-source builds inline without a build run or fingerprint", async () => {
    const out = io();
    await buildSource(sourceEnv({ BUILD_RUN_ID: "" }), client({}), out);
    assert.equal(out.outputs["build-source"], "inline");
    assert.equal(out.outputs["artifact-run-id"], "500");
    assert.equal(out.outputs["build-android-detox"], "true");
    assert.equal(out.outputs["build-ios"], "false");
});

test("build-source waits for the build run its finalize started the lanes from, and reads its SHA in any case", async () => {
    const states = [buildRun({ status: "in_progress", conclusion: null }), buildRun()].map((run) => ({
        ...run,
        display_title: `E2E Tests - App Build · android-detox · PR #4 · ${SHA.toUpperCase()}`,
    }));
    const waits: number[] = [];
    let t = 0;
    const out = io();
    await buildSource(
        sourceEnv(),
        client({ json: () => states.shift() }),
        out,
        async (ms) => {
            waits.push(ms);
            t += ms;
        },
        () => t,
    );
    assert.deepEqual(waits, [15000]);
    assert.equal(out.outputs["build-source"], "run");
    assert.equal(out.outputs["artifact-run-id"], "123");
    assert.equal(out.outputs["build-android-detox"], "false");
});

test("build-source refuses a build run that failed, another commit's, or one still running past the wait", async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
        [{ conclusion: "failure" }, /completed\/failure/],
        [{ display_title: `E2E Tests - App Build · android-detox · PR #4 · ${OLD}` }, /not "E2E Tests/],
        [{ status: "in_progress", conclusion: null }, /did not complete within 60s/],
    ];
    for (const [over, reason] of cases) {
        const out = io();
        let t = 0;
        await assert.rejects(
            buildSource(
                sourceEnv(),
                client({ json: () => buildRun(over) }),
                out,
                async (ms) => {
                    t += ms;
                },
                () => t,
            ),
            Halt,
        );
        assert.match(out.errors.join("\n"), reason);
    }
});

test("build-source accepts a run whose path carries a ref suffix", async () => {
    const out = io();
    await buildSource(
        sourceEnv(),
        client({ json: () => buildRun({ path: ".github/workflows/e2e-test-app-build.yml@refs/heads/main" }) }),
        out,
    );
    assert.equal(out.outputs["build-source"], "run");
});

test("build-source refuses another workflow's run or another repository's at once, without waiting", async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
        [{ path: ".github/workflows/e2e-test-ci.yml" }, /it is a run of \.github\/workflows\/e2e-test-ci\.yml/],
        [{ repository: { full_name: "someone/mattermost-mobile" } }, /it is not this repository's/],
    ];
    for (const [over, reason] of cases) {
        let reads = 0;
        const waits: number[] = [];
        const out = io();
        await assert.rejects(
            buildSource(
                sourceEnv(),
                client({
                    json: () => {
                        reads++;
                        return buildRun({ status: "in_progress", conclusion: null, ...over });
                    },
                }),
                out,
                async (ms) => {
                    waits.push(ms);
                },
                () => 0,
            ),
            Halt,
        );
        assert.equal(reads, 1);
        assert.deepEqual(waits, []);
        assert.match(out.errors.join("\n"), reason);
    }
});

test("build-source counts its requests against the wait, sleeps only what is left, and refuses a success seen past it", async () => {
    let t = 0;
    const timeouts: (number | undefined)[] = [];
    const states = [buildRun({ status: "in_progress", conclusion: null }), buildRun()];
    const gh = client({
        json: (_path, options) => {
            timeouts.push(options?.timeoutMs);
            t += 6000;
            return states.shift();
        },
    });
    const waits: number[] = [];
    const out = io();
    await assert.rejects(
        buildSource(
            sourceEnv({ WAIT_SECONDS: "20" }),
            gh,
            out,
            async (ms) => {
                waits.push(ms);
                t += ms;
            },
            () => t,
        ),
        Halt,
    );
    assert.deepEqual(waits, [14000]);
    assert.deepEqual(timeouts, [25000, 5000]);
    assert.match(out.errors.join("\n"), /did not complete within 20s/);
});

test("the SSO lanes share the Detox lanes' builds, so no build of their own is made", () => {
    assert.deepEqual(buildsFor("detox-ios,detox-ios-sso,detox-android-sso"), [
        { target: "ios", lanes: ["detox-ios", "detox-ios-sso"] },
        { target: "android-detox", lanes: ["detox-android-sso"] },
    ]);
});
