import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ACTION = fileURLToPath(new URL("..", import.meta.url));

test("bundle/index.js is what tsup builds from the source; run npm run build to update it", async () => {
    const out = await mkdtemp(join(tmpdir(), "e2e-bundle-"));
    try {
        await promisify(execFile)("npx", ["tsup", "--out-dir", out], { cwd: ACTION, maxBuffer: 64 * 1024 * 1024 });
        const built = await readFile(join(out, "index.js"), "utf8");
        const committed = await readFile(join(ACTION, "bundle", "index.js"), "utf8");
        assert.ok(built === committed, "bundle/index.js differs from a fresh build of src/");
    } finally {
        await rm(out, { recursive: true, force: true });
    }
});
