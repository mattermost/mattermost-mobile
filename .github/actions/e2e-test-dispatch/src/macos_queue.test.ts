import assert from "node:assert/strict";
import { test } from "node:test";
import type { Gh } from "./github.ts";
import type { Io } from "./io.ts";
import {
    clampDescription,
    countMacosUse,
    decideCapacity,
    macosCapacity,
    macosWatch,
    parseRepos,
    watchDescription,
    watchState,
    type Job,
} from "./macos_queue.ts";

const job = (name: string, status: string, label = "macos-26"): Job => ({ name, status, labels: [label] });

/** A Gh that answers run lists and job lists from tables, and records the statuses posted. */
function fakeGh(runs: Record<string, number[]>, jobs: Record<number, Job[] | (() => Job[])>) {
    const posted: Array<Record<string, unknown>> = [];
    const gh: Gh = {
        async json(path) {
            const list = path.match(/actions\/runs\?status=(\w+)/);
            if (list) return { workflow_runs: (runs[list[1]] ?? []).map((id) => ({ id })) };
            const jobList = path.match(/actions\/runs\/(\d+)\/jobs/);
            if (jobList) {
                const entry = jobs[Number(jobList[1])] ?? [];
                const value = typeof entry === "function" ? entry() : entry;
                return { jobs: value.map((j) => ({ name: j.name, status: j.status, labels: j.labels })) };
            }
            throw new Error(`unexpected ${path}`);
        },
        async text() {
            throw new Error("unused");
        },
        async pages() {
            throw new Error("unused");
        },
        async post(_path, body) {
            posted.push(body as Record<string, unknown>);
        },
    };
    return { gh, posted };
}

function memoryIo() {
    const lines: string[] = [];
    const io: Io = {
        output: () => {},
        summary: () => {},
        log: (line) => lines.push(line),
        error: (line) => lines.push(`error: ${line}`),
        notice: (line) => lines.push(`notice: ${line}`),
    };
    return { io, lines };
}

const ENV = { REPO: "o/mobile", SHA: "a".repeat(40), CONTEXT: "e2e-test/detox-ios", URL: "https://x/run/1" };

test("should count only the macOS jobs that are running or queued, across both run states", async () => {
    const { gh } = fakeGh(
        { in_progress: [1, 2], queued: [2, 3] },
        {
            1: [job("a", "in_progress"), job("b", "in_progress", "ubuntu-24.04"), job("c", "completed")],
            2: [job("d", "queued"), job("e", "in_progress")],
            3: [job("f", "queued", "macos-15")],
        },
    );
    assert.deepEqual(await countMacosUse(gh, "o/mobile"), { running: 2, queued: 2 });
});

test("should proceed when the workers fit and wait when they do not", () => {
    assert.equal(decideCapacity({ running: 10, queued: 0 }, 30, 50, "mobile").proceed, true);
    const waiting = decideCapacity({ running: 30, queued: 8 }, 30, 50, "mobile + desktop");
    assert.equal(waiting.proceed, false);
    assert.equal(
        waiting.description,
        "Waiting for macOS runners: 38 of 50 in use, 8 queued; 20 must be free (mobile + desktop)",
    );
});

test("should proceed at exactly 20 free runners even when the lane needs more, and wait at 19", () => {
    assert.equal(decideCapacity({ running: 30, queued: 0 }, 30, 50, "mobile").proceed, true);
    assert.equal(decideCapacity({ running: 31, queued: 0 }, 30, 50, "mobile").proceed, false);
});

test("should ask for only the runners a small lane needs", () => {
    assert.equal(decideCapacity({ running: 47, queued: 0 }, 3, 50, "mobile").proceed, true);
    assert.equal(decideCapacity({ running: 48, queued: 0 }, 3, 50, "mobile").proceed, false);
});

test("should keep a status description within GitHub's 140 characters", () => {
    assert.equal(clampDescription("x".repeat(200)).length, 140);
    assert.equal(clampDescription("short"), "short");
});

test("should keep only owner/name repositories", () => {
    assert.deepEqual(parseRepos("a/b, c/d ,bad,e/f/g,"), ["a/b", "c/d"]);
});

test("should report how many of the lane's workers started and how many are queued", () => {
    const state = watchState(
        [
            job("Detox iOS / dispatch-run-detox-ios-1", "in_progress"),
            job("Detox iOS / dispatch-run-detox-ios-2", "queued"),
            job("Detox iOS / dispatch-run-detox-ios-3", "queued"),
            job("Detox iOS / dispatch-begin", "completed", "ubuntu-24.04"),
            job("Detox iPad / dispatch-run-detox-ipad-1", "queued"),
        ],
        "dispatch-run-detox-ios-",
    );
    assert.deepEqual(state, { total: 3, started: 1, queued: 2 });
    assert.equal(watchDescription(state, 7), "Waiting for macOS runners: 1 of 3 workers started, 2 queued (7 min)");
    assert.equal(watchDescription({ total: 3, started: 3, queued: 0 }, 9), "Running on macOS: 3 of 3 workers started");
});

test("should wait while macOS is full, then go on once room appears, posting each change once", async () => {
    let looks = 0;
    const { gh, posted } = fakeGh(
        { in_progress: [1], queued: [] },
        {
            1: () => {
                looks++;
                return Array.from({ length: looks < 3 ? 45 : 5 }, (_, i) => job(`w${i}`, "in_progress"));
            },
        },
    );
    const { io } = memoryIo();
    let clock = 0;
    await macosCapacity({ ...ENV, NEED: "30", LIMIT: "50" }, gh, io, {
        countRepos: [{ repo: "o/mobile", gh }],
        sleep: async (ms) => {
            clock += ms;
        },
        now: () => clock,
    });
    assert.equal(looks, 3);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].state, "pending");
    assert.equal(posted[0].context, "e2e-test/detox-ios");
});

test("should go on after the time limit when macOS stays full", async () => {
    const { gh, posted } = fakeGh(
        { in_progress: [1], queued: [] },
        { 1: Array.from({ length: 50 }, (_, i) => job(`w${i}`, "in_progress")) },
    );
    const { io, lines } = memoryIo();
    let clock = 0;
    await macosCapacity({ ...ENV, NEED: "30", MAX_WAIT_MINUTES: "2", POLL_SECONDS: "60" }, gh, io, {
        countRepos: [{ repo: "o/mobile", gh }],
        sleep: async (ms) => {
            clock += ms;
        },
        now: () => clock,
    });
    assert.ok(lines.some((line) => line.startsWith("notice: still fewer than 20 free")));
    assert.match(String(posted.at(-1)?.description), /^Continuing without waiting/);
});

test("should go on without waiting when the jobs cannot be counted", async () => {
    const gh: Gh = {
        async json() {
            throw new Error("rate limited");
        },
        async text() {
            return "";
        },
        async pages() {
            return [];
        },
        async post() {},
    };
    const { io, lines } = memoryIo();
    await macosCapacity({ ...ENV, NEED: "30" }, gh, io, { countRepos: [{ repo: "o/mobile", gh }] });
    assert.ok(lines.some((line) => line.includes("could not count macOS jobs")));
});

test("should watch until no worker is queued, posting when the report changes", async () => {
    let looks = 0;
    const { gh, posted } = fakeGh(
        {},
        {
            7: () => {
                looks++;
                if (looks === 1) return [];
                const names = ["dispatch-run-detox-ios-1", "dispatch-run-detox-ios-2"];
                return [job(names[0], "in_progress"), job(names[1], looks < 4 ? "queued" : "in_progress")];
            },
        },
    );
    const { io } = memoryIo();
    let clock = 0;
    await macosWatch({ ...ENV, RUN_ID: "7", JOB_PREFIX: "dispatch-run-detox-ios-" }, gh, io, {
        sleep: async (ms) => {
            clock += ms;
        },
        now: () => clock,
    });
    assert.deepEqual(
        posted.map((p) => p.description),
        [
            "Waiting for macOS runners: 1 of 2 workers started, 1 queued (0 min)",
            "Waiting for macOS runners: 1 of 2 workers started, 1 queued (1 min)",
            "Running on macOS: 2 of 2 workers started",
        ],
    );
});

test("should wait 60 minutes by default before going on when macOS stays full", async () => {
    const { gh } = fakeGh(
        { in_progress: [1], queued: [] },
        { 1: Array.from({ length: 50 }, (_, i) => job(`w${i}`, "in_progress")) },
    );
    const { io } = memoryIo();
    let clock = 0;
    await macosCapacity({ ...ENV, NEED: "30" }, gh, io, {
        countRepos: [{ repo: "o/mobile", gh }],
        sleep: async (ms) => {
            clock += ms;
        },
        now: () => clock,
    });
    assert.equal(clock, 60 * 60_000);
});
