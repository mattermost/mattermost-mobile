import { copyFile, lstat, mkdir, readdir, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isTarget, refuse } from "./build.ts";
import { envValue } from "./io.ts";
import type { Env, Io } from "./io.ts";
import { memberPatterns, membersProblem, patternRegExp } from "./manifest.ts";

/** Every regular file under dir, as paths relative to it. A link or any other type is refused. */
async function filesUnder(dir: string, rel = ""): Promise<string[]> {
    const out: string[] = [];
    for (const entry of await readdir(join(dir, rel))) {
        const path = join(rel, entry);
        const info = await lstat(join(dir, path));
        if (info.isDirectory()) out.push(...(await filesUnder(dir, path)));
        else if (info.isFile()) out.push(path);
        else throw new Error(`${path} is not a regular file`);
    }
    return out;
}

const within = (dir: string, path: string) => {
    const rel = relative(resolve(dir), resolve(path));
    // A segment-exact check: a child literally named "..staged" must not be mistaken for a parent traversal.
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * Lays a build's artifact out as builds-manifest.json's members, for the shared cache's save, which takes the files
 * at exactly those paths and nothing else. The artifact keeps only the part of each path below its upload root (the
 * Detox APKs without android/app/build, the Maestro APK as a bare file), so each member is found by its file name:
 * each member's name must match exactly one file of SRC, and each file must be a member. The files are copied into
 * DEST, an empty directory outside the workspace, at the manifest's paths. Nothing is read from the files or run.
 */
export async function stage(env: Env, io: Io): Promise<void> {
    const target = envValue(env, "TARGET");
    const src = envValue(env, "SRC");
    const dest = envValue(env, "DEST");
    const workspace = envValue(env, "GITHUB_WORKSPACE");
    if (!isTarget(target)) refuse(io, `stage needs a target, not ${target}`);
    if (!isAbsolute(src) || !isAbsolute(dest) || (workspace && within(workspace, dest)))
        refuse(io, "stage reads an absolute SRC and writes only an absolute DEST outside the workspace");
    await mkdir(dest, { recursive: true });
    if ((await readdir(dest)).length > 0) refuse(io, `${dest} is not empty`);

    let files: string[];
    try {
        files = await filesUnder(src);
    } catch (e) {
        return refuse(io, `the build's artifact cannot be staged: ${(e as Error).message}`);
    }
    const members = memberPatterns(target)
        .map((pattern) => ({
            pattern,
            name: patternRegExp(basename(pattern)),
        }))
        .map((m) => ({ ...m, matches: files.filter((file) => m.name.test(basename(file))) }));
    for (const file of files) {
        if (!members.some((m) => m.name.test(basename(file)))) refuse(io, `${file} is not part of the ${target} build`);
    }
    for (const m of members) {
        if (m.matches.length !== 1) refuse(io, `${m.pattern} matches ${m.matches.length} files, not one`);
    }
    const staged = members.map((m) => join(dirname(m.pattern), basename(m.matches[0])));
    const problem = membersProblem(target, staged);
    if (problem) refuse(io, problem);
    try {
        for (const [i, m] of members.entries()) {
            await mkdir(join(dest, dirname(staged[i])), { recursive: true });
            await copyFile(join(src, m.matches[0]), join(dest, staged[i]));
        }
    } catch (e) {
        await rm(dest, { recursive: true, force: true });
        return refuse(io, `the build's files could not be staged: ${(e as Error).message}`);
    }
    io.output("dest", dest);
    io.log(`staged ${staged.length} file(s) of the ${target} build: ${staged.join(", ")}`);
}
