import assert from "node:assert/strict";
import { test } from "node:test";
import { github, nextLink } from "./github.ts";

test("the next page is the link GitHub marks rel=next", () => {
    assert.equal(nextLink(null), undefined);
    assert.equal(
        nextLink(
            '<https://api.github.com/repos/a/b/pulls/1/files?page=2>; rel="next", <https://api.github.com/repos/a/b/pulls/1/files?page=3>; rel="last"',
        ),
        "https://api.github.com/repos/a/b/pulls/1/files?page=2",
    );
});

function fakeFetch(calls: number): typeof fetch {
    return async () =>
        ({
            ok: true,
            status: 200,
            json: async () => ({ calls: ++calls }),
        }) as unknown as Response;
}

test("json accepts a fractional timeoutMs, rounded to a whole delay for AbortSignal.timeout", async () => {
    const result = await github("t", fakeFetch(0)).json("/x", { timeoutMs: 904999.75 });
    assert.deepEqual(result, { calls: 1 });
});

test("json refuses a non-finite timeoutMs without calling fetch", async () => {
    let called = false;
    const fetchImpl = (async () => {
        called = true;
        throw new Error("fetch must not run");
    }) as typeof fetch;
    const gh = github("t", fetchImpl);
    await assert.rejects(gh.json("/x", { timeoutMs: Infinity }), RangeError);
    await assert.rejects(gh.json("/x", { timeoutMs: NaN }), RangeError);
    assert.equal(called, false);
});
