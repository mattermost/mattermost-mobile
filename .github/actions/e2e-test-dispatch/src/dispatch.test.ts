import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, start, statuses } from "./dispatch.ts";
import type { Gh } from "./github.ts";
import { Halt } from "./io.ts";
import type { Env, Io } from "./io.ts";

const SHA = "a".repeat(40);
const paths = JSON.stringify({ fingerprintShared: ["app/"], fingerprintByPlatform: {}, triggerExtra: [] });

function io(): Io & { outputs: Record<string, string>; errors: string[]; notices: string[] } {
    const outputs: Record<string, string> = {};
    const errors: string[] = [];
    const notices: string[] = [];
    return {
        outputs,
        errors,
        notices,
        output: (name, value) => {
            outputs[name] = value;
        },
        summary: () => undefined,
        log: () => undefined,
        error: (line) => errors.push(line),
        notice: (line) => notices.push(line),
    };
}

function client(routes: {
    json?: (path: string) => unknown;
    text?: (path: string) => string;
    pages?: (path: string) => unknown[];
    post?: (path: string, body: unknown) => void;
}): Gh & { posts: { path: string; body: unknown }[] } {
    const posts: { path: string; body: unknown }[] = [];
    return {
        posts,
        json: async (path) => {
            if (!routes.json) throw new Error(`unexpected json ${path}`);
            return routes.json(path);
        },
        text: async (path) => {
            if (!routes.text) throw new Error(`unexpected text ${path}`);
            return routes.text(path);
        },
        pages: async (path) => {
            if (!routes.pages) throw new Error(`unexpected pages ${path}`);
            return routes.pages(path);
        },
        post: async (path, body) => {
            posts.push({ path, body });
            routes.post?.(path, body);
        },
    };
}

const hand = (over: Env = {}): Env => ({
    EVENT: "workflow_dispatch",
    DRY_RUN: "false",
    ENABLED: "false",
    REPO: "mattermost/mattermost-mobile",
    DISPATCH_REF: "main",
    INPUT_SHA: SHA,
    INPUT_PR: "",
    INPUT_LANES: "detox-ios",
    INPUT_ACCOUNT: "prod",
    INPUT_CHANNEL: "v1",
    INPUT_SERVER: "master",
    INPUT_IMAGE: "",
    ...over,
});

test("a hand run with a bad sha is refused and fails the job", async () => {
    const out = io();
    await assert.rejects(
        () => decide(hand({ INPUT_SHA: "nope" }), client({}), out),
        (e: unknown) => e instanceof Halt && e.code === 1,
    );
    assert.equal(out.outputs.decision, "refuse");
    assert.deepEqual(out.errors, ["commit_sha must be a full 40-character SHA"]);
    assert.deepEqual(out.notices, []);
});

const isHalt = (e: unknown) => e instanceof Halt && e.code === 0;

const forkRun = (over: Env = {}): Env => ({
    EVENT: "workflow_run",
    DRY_RUN: "false",
    ENABLED: "false",
    REPO: "mattermost/mattermost-mobile",
    RUN_SHA: SHA,
    RUN_BRANCH: "fork-branch",
    RUN_REPO: "someone/mattermost-mobile",
    RUN_EVENT: "pull_request",
    RUN_PRS: "[]",
    ...over,
});

test("a fork pull request dispatches only the Detox lanes and skips the path filter", async () => {
    const out = io();
    const pull = {
        number: 9,
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "fork-branch", repo: { full_name: "someone/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const gh = client({
        json: (path) => (path.includes("state=open") ? [pull] : pull),
    });
    await decide(forkRun(), gh, out);
    assert.equal(out.outputs.decision, "dispatch");
    assert.equal(out.outputs.pr, "9");
    assert.equal(out.outputs.start, "true");
    assert.equal(out.outputs.lanes, "detox-ios,detox-android");
    assert.equal(out.outputs["unrun-lanes"], "detox-ipad,maestro-ios,maestro-android");
    assert.equal(out.outputs.fork, "true");
    assert.equal(out.outputs.account, "prod");
    assert.equal(out.outputs.channel, "v1");
    assert.match(out.outputs.reason, /from a fork/);
});

test("a ci run calls prod on the v1 channel unless the account and channel inputs say otherwise", async () => {
    const base = {
        EVENT: "workflow_run",
        DRY_RUN: "false",
        ENABLED: "true",
        REPO: "mattermost/mattermost-mobile",
        RUN_SHA: SHA,
        RUN_BRANCH: "main",
        RUN_REPO: "mattermost/mattermost-mobile",
        RUN_EVENT: "push",
    };
    const unset = io();
    await decide(base, client({}), unset);
    assert.equal(unset.outputs.decision, "dispatch");
    assert.equal(unset.outputs.account, "prod");
    assert.equal(unset.outputs.channel, "v1");
    // This client cannot read the push's files, which counts as touching SSO, so both SSO lanes run too.
    assert.equal(
        unset.outputs.lanes,
        "detox-ios,detox-ipad,detox-android,maestro-ios,maestro-android,detox-ios-sso,detox-android-sso",
    );
    assert.equal(unset.outputs["unrun-lanes"], "");

    const dev = io();
    await decide({ ...base, INPUT_ACCOUNT: "Dev", INPUT_CHANNEL: "" }, client({}), dev);
    assert.equal(dev.outputs.account, "dev");
    assert.equal(dev.outputs.channel, "v1");

    const refused = io();
    await assert.rejects(
        () => decide({ ...base, INPUT_ACCOUNT: "staging" }, client({}), refused),
        (e: unknown) => e instanceof Halt && e.code === 0,
    );
    assert.equal(refused.outputs.decision, "refuse");
    assert.match(refused.outputs.reason, /prod or dev/);
});

test("a hand run of only Maestro lanes for a fork pull request is refused", async () => {
    const out = io();
    const pull = {
        number: 9,
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "fork-branch", repo: { full_name: "someone/mattermost-mobile" } },
        base: { ref: "main" },
    };
    await assert.rejects(
        () =>
            decide(
                hand({ INPUT_PR: "9", INPUT_LANES: "maestro-ios,maestro-android" }),
                client({ json: () => pull }),
                out,
            ),
        (e: unknown) => e instanceof Halt && e.code === 1,
    );
    assert.equal(out.outputs.decision, "refuse");
    assert.equal(out.outputs.start, undefined);
    assert.match(out.outputs.reason, /only the Detox lanes/);
});

test("E2E/Override skips and asks for the required statuses only when the variable is on", async () => {
    const pull = {
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "branch", repo: { full_name: "mattermost/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const gh = client({
        json: () => pull,
        pages: (path) => (path.includes("/commits/") ? [{ ...pull, number: 12 }] : [{ name: "E2E/Override" }]),
    });
    const skipped = io();
    await decide(
        {
            EVENT: "workflow_run",
            DRY_RUN: "false",
            ENABLED: "true",
            REPO: "mattermost/mattermost-mobile",
            RUN_SHA: SHA,
            RUN_BRANCH: "branch",
            RUN_REPO: "mattermost/mattermost-mobile",
            RUN_EVENT: "pull_request",
            RUN_PRS: JSON.stringify([{ number: 12, head: { sha: SHA, ref: "branch" } }]),
        },
        gh,
        skipped,
    );
    assert.equal(skipped.outputs.decision, "skip");
    assert.equal(skipped.outputs.post, "true");
    assert.equal(skipped.outputs.start, "false");
});

test("a same-repo pull request runs only the iOS and Android Detox lanes and settles the others", async () => {
    const pull = {
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "branch", repo: { full_name: "mattermost/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const out = io();
    await decide(
        {
            EVENT: "workflow_run",
            DRY_RUN: "false",
            ENABLED: "true",
            REPO: "mattermost/mattermost-mobile",
            RUN_SHA: SHA,
            RUN_BRANCH: "branch",
            RUN_REPO: "mattermost/mattermost-mobile",
            RUN_EVENT: "pull_request",
            RUN_PRS: JSON.stringify([{ number: 4, head: { sha: SHA, ref: "branch" } }]),
            PATHS: JSON.stringify({ fingerprintShared: ["app/"], fingerprintByPlatform: {}, triggerExtra: [] }),
        },
        client({
            json: () => pull,
            pages: (path) => (path.includes("/labels") ? [] : [{ filename: "app/index.ts", previous_filename: null }]),
        }),
        out,
    );
    assert.equal(out.outputs.decision, "dispatch");
    assert.equal(out.outputs.lanes, "detox-ios,detox-android");
    assert.equal(out.outputs["unrun-lanes"], "detox-ipad,maestro-ios,maestro-android");
});

test("a hand run for a pull request keeps the lanes it names", async () => {
    const pull = {
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "branch", repo: { full_name: "mattermost/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const out = io();
    await decide(
        hand({ INPUT_PR: "4", INPUT_LANES: "maestro-ios,detox-ipad", PATHS: paths }),
        client({
            json: (path) =>
                path.includes("/workflows/ci.yml/runs")
                    ? { workflow_runs: [{ status: "completed", conclusion: "success" }] }
                    : pull,
            pages: () => [{ filename: "app/index.ts", previous_filename: null }],
        }),
        out,
    );
    assert.equal(out.outputs.lanes, "maestro-ios,detox-ipad");
    assert.equal(out.outputs["unrun-lanes"], "");
});

test("a documentation-only pull request skips, and a short file list does not", async () => {
    const base = {
        EVENT: "workflow_run",
        DRY_RUN: "false",
        ENABLED: "true",
        REPO: "mattermost/mattermost-mobile",
        RUN_SHA: SHA,
        RUN_BRANCH: "branch",
        RUN_REPO: "mattermost/mattermost-mobile",
        RUN_EVENT: "pull_request",
        RUN_PRS: JSON.stringify([{ number: 4, head: { sha: SHA, ref: "branch" } }]),
        PATHS: paths,
    };
    const pull = {
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "branch", repo: { full_name: "mattermost/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const docsOnly = (heads: unknown[] | Error) =>
        client({
            json: () => pull,
            pages: (path) => {
                if (path.includes("/labels")) return [];
                if (path.includes("/commits/")) {
                    if (heads instanceof Error) throw heads;
                    return heads;
                }
                return [{ filename: "docs/readme.md", previous_filename: null }];
            },
        });

    const miss = io();
    await decide(base, docsOnly([{ ...pull, number: 4 }]), miss);
    assert.equal(miss.outputs.decision, "skip");
    assert.match(miss.outputs.reason, /no app-impacting files/);

    const shared = io();
    await decide(
        base,
        docsOnly([
            { ...pull, number: 4 },
            { ...pull, number: 7, base: { ref: "release-2.47" } },
        ]),
        shared,
    );
    assert.equal(shared.outputs.decision, "dispatch");
    assert.match(shared.outputs.reason, /also the head of pull request 7/);

    const moved = io();
    await decide(base, docsOnly([{ ...pull, number: 4, head: { ...pull.head, sha: "b".repeat(40) } }]), moved);
    assert.equal(moved.outputs.decision, "dispatch");
    assert.match(moved.outputs.reason, /moved off/);

    const unread = io();
    await decide(base, docsOnly(new TypeError("fetch failed")), unread);
    assert.equal(unread.outputs.decision, "dispatch");
    assert.match(unread.outputs.reason, /could not be read/);

    const offline = io();
    await decide(
        base,
        client({
            json: () => pull,
            pages: () => {
                throw new TypeError("fetch failed");
            },
        }),
        offline,
    );
    assert.equal(offline.outputs.decision, "dispatch");
    assert.match(offline.outputs.reason, /labels of pull request 4 could not be read/);

    const short = io();
    await decide(
        base,
        client({
            json: () => ({ ...pull, changed_files: 2 }),
            pages: (path) => (path.includes("/labels") ? [] : [{ filename: "docs/readme.md" }]),
        }),
        short,
    );
    assert.equal(short.outputs.decision, "dispatch");
    assert.match(short.outputs.reason, /lists 1 of 2/);
});

test("start posts the workflow dispatch and statuses posts the five required contexts", async () => {
    const gh = client({});
    const out = io();
    await start(
        {
            REF: "main",
            SHA,
            PR: "4",
            LANES: "detox-ios,detox-android",
            ACCOUNT: "prod",
            CHANNEL: "v1",
            SERVER: "master",
            IMAGE: "",
            GH_REPO: "mattermost/mattermost-mobile",
        },
        gh,
        out,
    );
    assert.equal(gh.posts.length, 1);
    assert.match(gh.posts[0].path, /e2e-test-ci\.yml\/dispatches$/);
    const body = gh.posts[0].body as { ref: string; inputs: Record<string, string> };
    assert.equal(body.ref, "main");
    assert.equal(body.inputs.commit_sha, SHA);
    assert.equal(body.inputs.pr_number, "4");
    assert.equal(body.inputs.e2e_test_stack_server_image, undefined);

    gh.posts.length = 0;
    await statuses(
        {
            PR: "4",
            SHA,
            REASON: "E2E/Override is set on pull request 4",
            REPO: "mattermost/mattermost-mobile",
            URL: "https://example.test/run",
        },
        gh,
        out,
    );
    assert.equal(gh.posts.length, 5);
    assert.equal((gh.posts[0].body as { description: string }).description, "E2E tests skipped — E2E/Override");
    assert.deepEqual(
        gh.posts.map((post) => (post.body as { context: string }).context),
        [
            "e2e-test/detox-ios",
            "e2e-test/detox-android",
            "e2e-test/detox-ipad",
            "e2e-test/maestro-ios",
            "e2e-test/maestro-android",
        ],
    );
});

test("statuses settles only the lanes it is given as not run on pull requests", async () => {
    const gh = client({});
    await statuses(
        {
            PR: "4",
            SHA,
            ONLY_LANES: "detox-ipad,maestro-ios,maestro-android",
            REPO: "mattermost/mattermost-mobile",
            URL: "https://example.test/run",
        },
        gh,
        io(),
    );
    assert.deepEqual(
        gh.posts.map((post) => (post.body as { context: string }).context),
        ["e2e-test/detox-ipad", "e2e-test/maestro-ios", "e2e-test/maestro-android"],
    );
    assert.ok(gh.posts.every((post) => (post.body as { state: string }).state === "success"));
    assert.match((gh.posts[0].body as { description: string }).description, /not run on pull requests/);
});

test("an empty path list still dispatches", async () => {
    const out = io();
    await decide(
        {
            EVENT: "workflow_run",
            DRY_RUN: "true",
            ENABLED: "true",
            REPO: "mattermost/mattermost-mobile",
            RUN_SHA: SHA,
            RUN_BRANCH: "branch",
            RUN_REPO: "mattermost/mattermost-mobile",
            RUN_EVENT: "pull_request",
            RUN_PRS: JSON.stringify([{ number: 4, head: { sha: SHA, ref: "branch" } }]),
            PATHS: "",
        },
        client({
            json: () => ({
                state: "open",
                changed_files: 1,
                head: { sha: SHA, ref: "branch", repo: { full_name: "mattermost/mattermost-mobile" } },
                base: { ref: "main" },
            }),
            pages: () => [],
        }),
        out,
    );
    assert.equal(out.outputs.decision, "dispatch");
    assert.equal(out.outputs.start, "false");
    assert.match(out.outputs.reason, /path list is empty/);
});

test("a fork pull request is looked up by its head, with the branch encoded", async () => {
    const out = io();
    const paths: string[] = [];
    const pull = {
        number: 9,
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "fix/a&b", repo: { full_name: "someone/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const gh = client({
        json: (path) => {
            paths.push(path);
            return path.includes("state=open") ? [pull] : pull;
        },
    });
    await decide(forkRun({ RUN_BRANCH: "fix/a&b" }), gh, out);
    assert.equal(out.outputs.pr, "9");
    assert.equal(
        paths[0],
        "/repos/mattermost/mattermost-mobile/pulls?state=open&head=someone%3Afix%2Fa%26b&per_page=100",
    );
});

test("a fork pull request whose head is not the ci commit, repo or base is refused", async () => {
    const base = {
        number: 9,
        state: "open",
        head: { sha: SHA, ref: "fork-branch", repo: { full_name: "someone/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const cases: Record<string, unknown> = {
        "a newer head": { ...base, head: { ...base.head, sha: "b".repeat(40) } },
        "another head repository": { ...base, head: { ...base.head, repo: { full_name: "other/mattermost-mobile" } } },
        "an untrusted base": { ...base, base: { ref: "feature" } },
        "a closed pull request": { ...base, state: "closed" },
    };
    for (const [name, pull] of Object.entries(cases)) {
        const out = io();
        await assert.rejects(decide(forkRun(), client({ json: () => [pull] }), out), isHalt);
        assert.equal(out.outputs.decision, "refuse", name);
        assert.match(out.outputs.reason, /no open fork pull request/, name);
    }
});

test("a fork whose ci run names a malformed repository is refused without a lookup", async () => {
    const out = io();
    await assert.rejects(decide(forkRun({ RUN_REPO: "someone/x?head=y" }), client({}), out), isHalt);
    assert.equal(out.outputs.decision, "refuse");
});

const pushRun = (over: Env = {}): Env => ({
    EVENT: "workflow_run",
    DRY_RUN: "false",
    ENABLED: "true",
    REPO: "mattermost/mattermost-mobile",
    RUN_SHA: SHA,
    RUN_BRANCH: "main",
    RUN_REPO: "mattermost/mattermost-mobile",
    RUN_EVENT: "push",
    ...over,
});

const WITH_SSO = "detox-ios,detox-ipad,detox-android,maestro-ios,maestro-android,detox-ios-sso,detox-android-sso";

test("a push adds both SSO lanes only when its commit touches SSO, and on doubt", async () => {
    const events = [{ type: "PushEvent", payload: { ref: "refs/heads/main", head: SHA, before: "c".repeat(40) } }];
    const commit = (files: string[]) =>
        client({
            json: (path) => (path.includes("/events") ? events : { files: files.map((filename) => ({ filename })) }),
        });

    const sso = io();
    await decide(pushRun(), commit(["app/screens/sso/index.tsx", "docs/readme.md"]), sso);
    assert.equal(sso.outputs.decision, "dispatch");
    assert.equal(sso.outputs.lanes, WITH_SSO);
    assert.match(sso.outputs.reason, /touches SSO/);

    const other = io();
    await decide(pushRun(), commit(["app/screens/home/index.tsx"]), other);
    assert.equal(other.outputs.lanes, "detox-ios,detox-ipad,detox-android,maestro-ios,maestro-android");

    const release = io();
    await decide(pushRun({ RUN_BRANCH: "release-2.47" }), commit(["detox/e2e/support/sso_ldap.ts"]), release);
    assert.equal(release.outputs.lanes, WITH_SSO);

    const unread = io();
    await decide(
        pushRun(),
        client({
            json: () => {
                throw new TypeError("fetch failed");
            },
        }),
        unread,
    );
    assert.equal(unread.outputs.lanes, WITH_SSO);

    const full = io();
    await decide(pushRun(), commit(Array.from({ length: 300 }, (_, i) => `docs/${i}.md`)), full);
    assert.equal(full.outputs.lanes, WITH_SSO);
});

test("a push reads its whole before..after range when the push event is found", async () => {
    const before = "c".repeat(40);
    const events = [{ type: "PushEvent", payload: { ref: "refs/heads/main", head: SHA, before } }];
    const paths: string[] = [];
    const ranged = (files: string[]) =>
        client({
            json: (path) => {
                paths.push(path);
                return path.includes("/events") ? events : { files: files.map((filename) => ({ filename })) };
            },
        });

    // The head commit alone is clean, the earlier commit of the push is not: only the range sees it.
    const sso = io();
    await decide(pushRun(), ranged(["app/screens/sso/index.tsx"]), sso);
    assert.equal(sso.outputs.lanes, WITH_SSO);
    assert.ok(paths.some((path) => path.includes(`/compare/${before}...${SHA}`)));

    // An unknown before commit (the events lag, or cannot be read) may hide earlier commits of the push, so it counts
    // as touching SSO without reading the head commit.
    const unknown = io();
    paths.length = 0;
    await decide(
        pushRun(),
        client({
            json: (path) => {
                paths.push(path);
                if (path.includes("/events")) return [];
                return { files: [{ filename: "docs/readme.md" }] };
            },
        }),
        unknown,
    );
    assert.equal(unknown.outputs.lanes, WITH_SSO);
    assert.equal(paths.length, 1);

    const failed = io();
    await decide(
        pushRun(),
        client({
            json: (path) => {
                if (path.includes("/events")) throw new TypeError("fetch failed");
                return { files: [{ filename: "docs/readme.md" }] };
            },
        }),
        failed,
    );
    assert.equal(failed.outputs.lanes, WITH_SSO);

    // A new branch has an all-zero before commit, so its push may hold several commits: it counts as touching SSO
    // without reading the head commit alone.
    const created = io();
    paths.length = 0;
    await decide(
        pushRun(),
        client({
            json: (path) => {
                paths.push(path);
                if (path.includes("/events"))
                    return [
                        { type: "PushEvent", payload: { ref: "refs/heads/main", head: SHA, before: "0".repeat(40) } },
                    ];
                return { files: [{ filename: "docs/readme.md" }] };
            },
        }),
        created,
    );
    assert.equal(created.outputs.lanes, WITH_SSO);
    assert.equal(paths.length, 1);

    const full = io();
    await decide(pushRun(), ranged(Array.from({ length: 300 }, (_, i) => `docs/${i}.md`)), full);
    assert.equal(full.outputs.lanes, WITH_SSO);
});

test("a pull request adds only the Android SSO lane, and only when it touches SSO", async () => {
    const base = {
        EVENT: "workflow_run",
        DRY_RUN: "false",
        ENABLED: "true",
        REPO: "mattermost/mattermost-mobile",
        RUN_SHA: SHA,
        RUN_BRANCH: "branch",
        RUN_REPO: "mattermost/mattermost-mobile",
        RUN_EVENT: "pull_request",
        RUN_PRS: JSON.stringify([{ number: 4, head: { sha: SHA, ref: "branch" } }]),
        PATHS: paths,
    };
    const pull = {
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "branch", repo: { full_name: "mattermost/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const changing = (filename: string) =>
        client({
            json: () => pull,
            pages: (path) => (path.includes("/labels") ? [] : [{ filename, previous_filename: null }]),
        });

    const sso = io();
    await decide(base, changing("app/screens/login/form.tsx"), sso);
    assert.equal(sso.outputs.decision, "dispatch");
    assert.equal(sso.outputs.lanes, "detox-ios,detox-android,detox-android-sso");
    assert.match(sso.outputs.reason, /touches SSO/);

    const other = io();
    await decide(base, changing("app/screens/home/index.tsx"), other);
    assert.equal(other.outputs.lanes, "detox-ios,detox-android");

    const dispatcherOnly = io();
    await decide(
        base,
        client({
            json: () => pull,
            pages: (path) => {
                if (path.includes("/labels")) return [];
                if (path.includes("/commits/")) return [{ ...pull, number: 4 }];
                return [{ filename: ".github/actions/e2e-test-dispatch/src/x.ts", previous_filename: null }];
            },
        }),
        dispatcherOnly,
    );
    // No app-impacting file: the required lanes stay skipped, with their statuses posted, and only the SSO lane starts.
    assert.equal(dispatcherOnly.outputs.decision, "skip");
    assert.equal(dispatcherOnly.outputs.start, "true");
    assert.equal(dispatcherOnly.outputs.post, "true");
    assert.equal(dispatcherOnly.outputs.lanes, "detox-android-sso");
    assert.match(dispatcherOnly.outputs.reason, /touches SSO/);

    const docsOnly = io();
    await decide(
        base,
        client({
            json: () => pull,
            pages: (path) => {
                if (path.includes("/labels")) return [];
                if (path.includes("/commits/")) return [{ ...pull, number: 4 }];
                return [{ filename: "docs/readme.md", previous_filename: null }];
            },
        }),
        docsOnly,
    );
    assert.equal(docsOnly.outputs.decision, "skip");

    // A skip blocked by another pull request with the same head becomes a dispatch, which still adds the SSO lane.
    const blocked = io();
    await decide(
        base,
        client({
            json: () => pull,
            pages: (path) => {
                if (path.includes("/labels")) return [];
                if (path.includes("/commits/"))
                    return [
                        { ...pull, number: 4 },
                        { ...pull, number: 5 },
                    ];
                return [{ filename: ".github/actions/e2e-test-dispatch/src/x.ts", previous_filename: null }];
            },
        }),
        blocked,
    );
    assert.equal(blocked.outputs.decision, "dispatch");
    assert.equal(blocked.outputs.lanes, "detox-ios,detox-android,detox-android-sso");

    // Labels that cannot be read fail open to E2E, which includes the SSO lane.
    const unreadable = io();
    await decide(
        base,
        client({
            json: () => pull,
            pages: (path) => {
                if (path.includes("/labels")) throw new TypeError("fetch failed");
                return [];
            },
        }),
        unreadable,
    );
    assert.equal(unreadable.outputs.decision, "dispatch");
    assert.equal(unreadable.outputs.lanes, "detox-ios,detox-android,detox-android-sso");

    const fork = io();
    await decide(
        base,
        client({
            json: () => ({ ...pull, head: { ...pull.head, repo: { full_name: "someone/fork" } } }),
            pages: () => [{ filename: ".github/actions/e2e-test-dispatch/src/x.ts" }],
        }),
        fork,
    );
    assert.equal(fork.outputs.decision, "dispatch");
    assert.doesNotMatch(fork.outputs.lanes, /sso/);
});

test("a hand run keeps the SSO lanes it names, except for a fork pull request", async () => {
    const ci = { workflow_runs: [{ status: "completed", conclusion: "success" }] };
    const named = io();
    await decide(hand({ INPUT_LANES: "detox-ios-sso, detox-android-sso" }), client({ json: () => ci }), named);
    assert.equal(named.outputs.lanes, "detox-ios-sso,detox-android-sso");

    const pull = {
        number: 9,
        state: "open",
        changed_files: 1,
        head: { sha: SHA, ref: "fork-branch", repo: { full_name: "someone/mattermost-mobile" } },
        base: { ref: "main" },
    };
    const fork = io();
    await decide(
        hand({ INPUT_PR: "9", INPUT_LANES: "detox-ios,detox-android-sso" }),
        client({ json: (path) => (path.includes("/pulls/9") ? pull : ci) }),
        fork,
    );
    assert.equal(fork.outputs.lanes, "detox-ios");
});
