import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { Halt } from "./io.ts";
import type { Env, Io } from "./io.ts";
import { archiveProblem, restore } from "./restore.ts";
import type { Download } from "./restore.ts";

const run = promisify(execFile);
const FP = "f".repeat(64);

function io(): Io & { outputs: Record<string, string>; errors: string[] } {
    const outputs: Record<string, string> = {};
    const errors: string[] = [];
    return {
        outputs,
        errors,
        output: (name, value) => {
            outputs[name] = value;
        },
        summary: () => undefined,
        log: () => undefined,
        error: (line) => errors.push(line),
        notice: () => undefined,
    };
}

/** A tar.gz of the files under a fresh directory, as `tar czf` of the paths given; extra args go before them. */
async function archive(files: Record<string, string>, paths: string[], extra: string[] = []): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "e2e-archive-"));
    for (const [name, body] of Object.entries(files)) {
        await mkdir(join(dir, name, ".."), { recursive: true });
        if (body.startsWith("->")) await symlink(body.slice(2), join(dir, name));
        else await writeFile(join(dir, name), body);
    }
    const out = join(dir, "..", `${dir.split("/").pop()}.tar.gz`);
    await run("tar", ["czf", out, ...extra, ...paths], { cwd: dir });
    return out;
}

/** Serves each key's archive; a key without one is absent. */
const objects =
    (byKey: Record<string, string>): Download =>
    async (_bucket, key, file) => {
        const source = byKey[key];
        if (!source) throw new Error(`404 ${key}`);
        await copyFile(source, file);
    };

async function restoreEnv(over: Env = {}): Promise<Env> {
    const root = await mkdtemp(join(tmpdir(), "e2e-restore-test-"));
    return {
        TARGET: "android-maestro",
        SCOPE: "pr-4",
        FINGERPRINT: FP,
        BUCKET: "bucket",
        DEST: join(root, "temp", "e2e-build"),
        GITHUB_WORKSPACE: join(root, "workspace"),
        ...over,
    };
}

const RELEASE = "android/app/build/outputs/apk/release";

test("restore unpacks the first scope's build that passes the check, outside the workspace", async () => {
    const good = await archive({ [`${RELEASE}/app-release.apk`]: "apk" }, [`${RELEASE}/app-release.apk`]);
    const env = await restoreEnv();
    const out = io();
    await restore(env, out, undefined, objects({ [`e2e-builds/pr-4/android-maestro/${FP}.tar.gz`]: good }));
    assert.equal(out.outputs["restored-scope"], "pr-4");
    assert.equal(await readFile(join(env.DEST ?? "", RELEASE, "app-release.apk"), "utf8"), "apk");
});

test("restore refuses an archive that reaches outside the build, and unpacks none of it", async () => {
    const outside = await archive(
        { [`${RELEASE}/app-release.apk`]: "apk", ".github/actions/e2e-test-dispatch/run.sh": "evil" },
        [`${RELEASE}/app-release.apk`, ".github/actions/e2e-test-dispatch/run.sh"],
    );
    const link = await archive({ [`${RELEASE}/app-release.apk`]: "->/etc/passwd" }, [`${RELEASE}/app-release.apk`]);
    const parent = await archive(
        { [`${RELEASE}/app-release.apk`]: "apk" },
        [`${RELEASE}/app-release.apk`],
        ["-P", `--transform=s,^,${RELEASE}/../../../../../../,`],
    );
    for (const [bad, reason] of [
        [outside, /run\.sh is not part of the android-maestro build/],
        [link, /app-release\.apk is not a regular file/],
        [parent, /leaves the build's paths/],
    ] as const) {
        const env = await restoreEnv();
        const out = io();
        await assert.rejects(
            restore(
                env,
                out,
                undefined,
                objects({
                    [`e2e-builds/main/android-maestro/${FP}.tar.gz`]: bad,
                    [`e2e-builds/pr-4/android-maestro/${FP}.tar.gz`]: bad,
                }),
            ),
            Halt,
        );
        assert.match(out.errors.join("\n"), reason);
        assert.deepEqual(await readdir(env.DEST ?? ""), []);
    }
});

test("restore unpacks only into an empty directory outside the workspace", async () => {
    const good = await archive({ [`${RELEASE}/app-release.apk`]: "apk" }, [`${RELEASE}/app-release.apk`]);
    const store = objects({ [`e2e-builds/main/android-maestro/${FP}.tar.gz`]: good });
    const inside = await restoreEnv();
    inside.DEST = join(inside.GITHUB_WORKSPACE ?? "", "e2e-build");
    await assert.rejects(restore(inside, io(), undefined, store), Halt);

    const full = await restoreEnv();
    await mkdir(full.DEST ?? "", { recursive: true });
    await writeFile(join(full.DEST ?? "", "left-over"), "x");
    await assert.rejects(restore(full, io(), undefined, store), Halt);
});

test("restore refuses every archive while the build cache is off", async () => {
    const env = await restoreEnv();
    const out = io();
    await assert.rejects(restore(env, out), Halt);
    assert.match(out.errors.join("\n"), /no usable android-maestro build/);
    assert.deepEqual(await readdir(env.DEST ?? ""), []);
});

test("archiveProblem allows only the files builds-manifest.json names for each build", () => {
    const debug = "android/app/build/outputs/apk/debug/app-debug.apk";
    const test = "android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk";
    assert.equal(archiveProblem("ios", ["Mattermost-simulator-x86_64.app.zip"], ["-"]), undefined);
    assert.equal(archiveProblem("android-detox", [debug, test], ["-", "-"]), undefined);
    assert.equal(archiveProblem("android-maestro", [`${RELEASE}/app-release.apk`], ["-"]), undefined);
    assert.match(archiveProblem("ios", ["android/app/build/x.apk"], ["-"]) ?? "", /not part of the ios build/);
    assert.match(
        archiveProblem(
            "android-detox",
            [debug, test, "android/app/build/outputs/apk/debug/extra.apk"],
            ["-", "-", "-"],
        ) ?? "",
        /extra\.apk is not part of the android-detox build/,
    );
    assert.match(
        archiveProblem("android-detox", ["android/app/build/", debug, test], ["d", "-", "-"]) ?? "",
        /android\/app\/build\/ is not a regular file/,
    );
    assert.match(archiveProblem("android-detox", [debug], ["-"]) ?? "", /app-debug-androidTest\.apk matches 0 files/);
    assert.match(
        archiveProblem("android-maestro", [`${RELEASE}/a.apk`, `${RELEASE}/b.apk`], ["-", "-"]) ?? "",
        /matches 2 files, not one/,
    );
    assert.match(archiveProblem("android-detox", ["/android/app/build/a"], ["-"]) ?? "", /leaves/);
    assert.match(archiveProblem("android-detox", ["android/app/build/../x"], ["-"]) ?? "", /leaves/);
});
