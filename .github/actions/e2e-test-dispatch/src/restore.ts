import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { FINGERPRINT, cacheKey, isTarget, readScopes, refuse } from "./build.ts";
import type { Target } from "./build.ts";
import { envValue } from "./io.ts";
import { membersProblem } from "./manifest.ts";
import type { Env, Io } from "./io.ts";

const SCOPE = /^(?:main|pr-[1-9][0-9]{0,6}|branch-[A-Za-z0-9._-]{1,60})$/;

/** GNU tar's listing of an archive: each member's name, and its type, the first letter of its verbose line. */
export interface Tar {
    list(archive: string): Promise<{ names: string[]; types: string[] }>;
    extract(archive: string, dest: string): Promise<void>;
}

/** Downloads one object to a file. */
export type Download = (bucket: string, key: string, file: string) => Promise<void>;

const run = promisify(execFile);
const lines = (text: string) => text.split("\n").filter((line) => line !== "");

export function systemTar(): Tar {
    const tar = (args: string[]) => run("tar", args, { maxBuffer: 256 * 1024 * 1024 });
    return {
        async list(archive) {
            const [names, verbose] = await Promise.all([
                tar(["--quoting-style=escape", "-tzf", archive]),
                tar(["--quoting-style=escape", "-tvzf", archive]),
            ]);
            return { names: lines(names.stdout), types: lines(verbose.stdout).map((line) => line[0]) };
        },
        async extract(archive, dest) {
            await tar(["-xzf", archive, "-C", dest, "--no-same-owner", "--no-same-permissions"]);
        },
    };
}

/** The build cache has no credentials until it is wired to the shared OIDC cache, so nothing is downloaded. */
export const cacheOff: Download = () => Promise.reject(new Error("the build cache is off"));

/**
 * Why the archive cannot be restored for the target, or undefined: every member must be a regular file (no
 * directories, links or devices) named by builds-manifest.json for the target, a relative path without "..", and each
 * pattern of the manifest must match exactly one of them.
 */
export function archiveProblem(target: Target, names: string[], types: string[]): string | undefined {
    if (names.length !== types.length) return "its listing could not be read";
    for (const [i, name] of names.entries()) {
        if (types[i] !== "-") return `${name} is not a regular file`;
        if (name.startsWith("/") || name.split("/").includes("..")) return `${name} leaves the build's paths`;
    }
    return membersProblem(target, names);
}

const within = (dir: string, path: string) => {
    const rel = relative(resolve(dir), resolve(path));
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * restore-build's restore: the build's archive from the cache, from main first and then the run's own scope, checked
 * member by member against builds-manifest.json, then unpacked into DEST, an empty directory outside the workspace. Nothing in
 * the job runs from DEST; it is only uploaded. Refuses when no scope has a usable archive. Until the cache is wired to
 * the shared OIDC cache there is no download, so it always refuses; restore-build is not reached.
 */
export async function restore(env: Env, io: Io, tar: Tar = systemTar(), download: Download = cacheOff): Promise<void> {
    const target = envValue(env, "TARGET");
    const scope = envValue(env, "SCOPE");
    const fingerprint = envValue(env, "FINGERPRINT");
    const bucket = envValue(env, "BUCKET");
    const dest = envValue(env, "DEST");
    const workspace = envValue(env, "GITHUB_WORKSPACE");
    if (!isTarget(target) || !SCOPE.test(scope) || !FINGERPRINT.test(fingerprint) || !bucket)
        refuse(io, "restore needs a target, scope, fingerprint and bucket");
    if (!isAbsolute(dest) || (workspace && within(workspace, dest)))
        refuse(io, `restore unpacks only into an absolute path outside the workspace, not ${dest}`);
    await mkdir(dest, { recursive: true });
    if ((await readdir(dest)).length > 0) refuse(io, `${dest} is not empty`);

    const work = await mkdtemp(join(tmpdir(), "e2e-restore-"));
    try {
        for (const from of readScopes(scope)) {
            const key = cacheKey(from, target, fingerprint);
            const archive = join(work, `${from}.tar.gz`);
            try {
                await download(bucket, key, archive);
            } catch (e) {
                io.log(`s3://${bucket}/${key}: could not be downloaded: ${firstLine(e)}`);
                continue;
            }
            let problem: string | undefined;
            try {
                const { names, types } = await tar.list(archive);
                problem = archiveProblem(target, names, types);
            } catch (e) {
                problem = `it could not be listed: ${firstLine(e)}`;
            }
            if (problem) {
                io.error(`refusing s3://${bucket}/${key}: ${problem}`);
                continue;
            }
            try {
                await tar.extract(archive, dest);
            } catch (e) {
                io.error(`s3://${bucket}/${key} could not be unpacked: ${firstLine(e)}`);
                await rm(dest, { recursive: true, force: true });
                await mkdir(dest, { recursive: true });
                continue;
            }
            io.output("restored-scope", from);
            io.log(`restored the ${target} build ${fingerprint.slice(0, 12)} from ${from} into ${dest}`);
            return;
        }
    } finally {
        await rm(work, { recursive: true, force: true });
    }
    refuse(io, `no usable ${target} build ${fingerprint.slice(0, 12)} in ${readScopes(scope).join(", ")}`);
}

const firstLine = (e: unknown) =>
    String((e as { stderr?: string }).stderr || (e instanceof Error ? e.message : e))
        .trim()
        .split("\n")[0];
