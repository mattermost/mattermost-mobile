import assert from "node:assert/strict";
import { test } from "node:test";
import type { Gh } from "./github.ts";
import { Halt, type Io } from "./io.ts";
import { coderabbitGate, verdictFor } from "./coderabbit_gate.ts";

const BOT = "coderabbitai[bot]";
const SHA = "a".repeat(40);
const OLD = "b".repeat(40);

const review = (state: string, commit: string, at: string, login = BOT) => ({
    user: { login },
    state,
    commit_id: commit,
    submitted_at: at,
});

function fakeGh(reviewsAt: () => unknown[]) {
    const posted: Array<Record<string, unknown>> = [];
    const gh: Gh = {
        async json() {
            throw new Error("unused");
        },
        async text() {
            throw new Error("unused");
        },
        async pages() {
            return reviewsAt();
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

const ENV = { REPO: "o/mobile", PR: "7", SHA, URL: "https://x/run/1" };

function clock() {
    let t = 0;
    return {
        sleep: async (ms: number) => {
            t += ms;
        },
        now: () => t,
    };
}

test("should ignore a verdict given to an older commit and one from another reviewer", () => {
    const items = [
        review("APPROVED", OLD, "2026-12-06T01:00:00Z"),
        review("APPROVED", SHA, "2026-12-06T02:00:00Z", "someone"),
    ];
    assert.equal(verdictFor(items, BOT, SHA), "none");
});

test("should take the latest review of the commit as the verdict", () => {
    const items = [
        review("APPROVED", SHA, "2026-12-06T01:00:00Z"),
        review("CHANGES_REQUESTED", SHA, "2026-12-06T02:00:00Z"),
    ];
    assert.equal(verdictFor(items, BOT, SHA), "changes_requested");
    assert.equal(verdictFor([...items, review("APPROVED", SHA, "2026-12-06T03:00:00Z")], BOT, SHA), "approved");
});

test("should not treat a review that was never submitted as a verdict", () => {
    assert.equal(verdictFor([{ ...review("APPROVED", SHA, ""), submitted_at: null }], BOT, SHA), "none");
});

test("should pass at once, without waiting, when the commit is already approved", async () => {
    const { gh, posted } = fakeGh(() => [
        review("CHANGES_REQUESTED", OLD, "2026-12-06T01:00:00Z"),
        review("APPROVED", SHA, "2026-12-06T02:00:00Z"),
    ]);
    const { io } = memoryIo();
    let slept = 0;
    await coderabbitGate(ENV, gh, io, {
        sleep: async () => {
            slept++;
        },
    });
    assert.equal(slept, 0);
    assert.deepEqual(
        posted.map((p) => [p.state, p.context]),
        [["success", "e2e-test/coderabbit-approval"]],
    );
});

test("should wait for an approval that arrives after the run started", async () => {
    let looks = 0;
    const { gh, posted } = fakeGh(() => {
        looks++;
        return looks < 3
            ? [review("COMMENTED", SHA, "2026-12-06T01:00:00Z")]
            : [review("APPROVED", SHA, "2026-12-06T02:00:00Z")];
    });
    const { io } = memoryIo();
    await coderabbitGate(ENV, gh, io, clock());
    assert.equal(looks, 3);
    assert.deepEqual(
        posted.map((p) => p.state),
        ["pending", "pending", "success"],
    );
    assert.equal(
        posted[0].description,
        "Waiting for CodeRabbit approval: it has only commented on this commit (0 min)",
    );
});

test("should fail after the time limit when the commit is not approved", async () => {
    const { gh, posted } = fakeGh(() => [review("CHANGES_REQUESTED", SHA, "2026-12-06T01:00:00Z")]);
    const { io, lines } = memoryIo();
    await assert.rejects(
        coderabbitGate({ ...ENV, MAX_WAIT_MINUTES: "2" }, gh, io, clock()),
        (e) => e instanceof Halt && e.code === 1,
    );
    assert.equal(posted.at(-1)?.state, "failure");
    assert.equal(
        posted.at(-1)?.description,
        "CodeRabbit did not approve this commit within 2 min: it requested changes on this commit",
    );
    assert.ok(lines.some((line) => line.includes("Re-run the workflow")));
});

test("should fail, not pass, when the reviews cannot be read until the time limit", async () => {
    const { gh, posted } = fakeGh(() => {
        throw new Error("rate limited");
    });
    const { io } = memoryIo();
    await assert.rejects(coderabbitGate({ ...ENV, MAX_WAIT_MINUTES: "1" }, gh, io, clock()), Halt);
    assert.equal(posted.at(-1)?.state, "failure");
});

test("should pass without a pull request, and refuse a malformed commit", async () => {
    const { gh, posted } = fakeGh(() => []);
    const { io } = memoryIo();
    await coderabbitGate({ ...ENV, PR: "" }, gh, io);
    assert.equal(posted.length, 0);
    await assert.rejects(coderabbitGate({ ...ENV, SHA: "abc" }, gh, io), Halt);
});
