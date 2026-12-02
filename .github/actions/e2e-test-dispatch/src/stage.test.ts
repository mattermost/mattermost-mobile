import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { Halt } from "./io.ts";
import type { Env, Io } from "./io.ts";
import { stage } from "./stage.ts";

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

/** An artifact's directory with the files at the given relative paths, and an empty place to stage them. */
async function fixture(files: string[]): Promise<{ src: string; dest: string }> {
    const root = await mkdtemp(join(tmpdir(), "stage-"));
    const src = join(root, "src");
    for (const file of files) {
        await mkdir(join(src, dirname(file)), { recursive: true });
        await writeFile(join(src, file), file);
    }
    await mkdir(src, { recursive: true });
    return { src, dest: join(root, "dest") };
}

const env = (target: string, src: string, dest: string, over: Env = {}): Env => ({
    TARGET: target,
    SRC: src,
    DEST: dest,
    GITHUB_WORKSPACE: "/workspace",
    ...over,
});

const listing = async (dir: string, rel = ""): Promise<string[]> => {
    const out: string[] = [];
    for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
        const path = join(rel, entry.name);
        if (entry.isDirectory()) out.push(...(await listing(dir, path)));
        else out.push(path);
    }
    return out.sort();
};

test("stage lays the Detox APKs out at the manifest's paths, whatever root the artifact kept", async () => {
    const { src, dest } = await fixture([
        "outputs/apk/debug/app-debug.apk",
        "outputs/apk/androidTest/debug/app-debug-androidTest.apk",
    ]);
    await stage(env("android-detox", src, dest), io());
    assert.deepEqual(await listing(dest), [
        "android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk",
        "android/app/build/outputs/apk/debug/app-debug.apk",
    ]);
    assert.equal(
        await readFile(join(dest, "android/app/build/outputs/apk/debug/app-debug.apk"), "utf8"),
        "outputs/apk/debug/app-debug.apk",
    );
});

test("stage puts the iOS app at the root and the Maestro APK in the release directory", async () => {
    const ios = await fixture(["Mattermost-simulator-arm64.app.zip"]);
    await stage(env("ios", ios.src, ios.dest), io());
    assert.deepEqual(await listing(ios.dest), ["Mattermost-simulator-arm64.app.zip"]);
    const maestro = await fixture(["app-release.apk"]);
    await stage(env("android-maestro", maestro.src, maestro.dest), io());
    assert.deepEqual(await listing(maestro.dest), ["android/app/build/outputs/apk/release/app-release.apk"]);
});

test("stage refuses an artifact with a missing, repeated or extra file, and one with a link", async () => {
    const cases: [string, string[], RegExp][] = [
        ["android-detox", ["outputs/apk/debug/app-debug.apk"], /app-debug-androidTest\.apk matches 0 files/],
        [
            "android-detox",
            [
                "outputs/apk/debug/app-debug.apk",
                "outputs/apk/androidTest/debug/app-debug-androidTest.apk",
                "x/other.apk",
            ],
            /other\.apk is not part of the android-detox build/,
        ],
        ["android-maestro", ["a.apk", "b/c.apk"], /matches 2 files/],
        ["ios", [], /matches 0 files/],
    ];
    for (const [target, files, want] of cases) {
        const { src, dest } = await fixture(files);
        const out = io();
        await assert.rejects(stage(env(target, src, dest), out), Halt);
        assert.match(out.errors.join("\n"), want);
        assert.deepEqual(out.outputs, {});
    }
    const linked = await fixture(["app-release.apk"]);
    await symlink("/etc/passwd", join(linked.src, "link.apk"));
    const out = io();
    await assert.rejects(stage(env("android-maestro", linked.src, linked.dest), out), Halt);
    assert.match(out.errors.join("\n"), /link\.apk is not a regular file/);
});

test("stage writes only to an empty absolute directory outside the workspace", async () => {
    const { src, dest } = await fixture(["app-release.apk"]);
    const workspace = dirname(dest);
    await assert.rejects(stage(env("android-maestro", src, dest, { GITHUB_WORKSPACE: workspace }), io()), Halt);
    // A child literally named "..staged" is still inside the workspace: relative() returns just that one segment,
    // with no separator, which must not be mistaken for an escape via "..".
    const dotted = join(workspace, "..staged");
    await assert.rejects(stage(env("android-maestro", src, dotted, { GITHUB_WORKSPACE: workspace }), io()), Halt);
    await assert.rejects(stage(env("android-maestro", src, "relative"), io()), Halt);
    await assert.rejects(stage(env("android", src, dest), io()), Halt);
    await mkdir(dest, { recursive: true });
    await writeFile(join(dest, "x"), "");
    await assert.rejects(stage(env("android-maestro", src, dest), io()), Halt);
});
