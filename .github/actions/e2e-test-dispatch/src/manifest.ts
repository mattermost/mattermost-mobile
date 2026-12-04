import manifest from "../builds-manifest.json" with { type: "json" };
import type { Target } from "./build.ts";

/**
 * builds-manifest.json is the one list of the files each build hands the lanes, by the build's name, as in its commit
 * status e2e-test/<name>. The workflows that upload a build and the restore that checks an archive follow it, and
 * guard.test.ts fails when they do not. A "*" stands for one or more characters of a file name, never a "/"; each
 * pattern matches exactly one file.
 */
export type BuildName = keyof typeof manifest;

/** The one place an internal target id becomes a build name. */
export const BUILD_NAME_OF: Record<Target, BuildName> = {
    ios: "ios-simulator-build",
    "android-detox": "android-debug-build",
    "android-maestro": "android-release-build",
};

/** The exact member patterns of the target's build. */
export function memberPatterns(target: Target): readonly string[] {
    return manifest[BUILD_NAME_OF[target]];
}

/** The regular expression of one member pattern. */
export function patternRegExp(pattern: string): RegExp {
    const body = pattern
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\/-]/g, "\\$&"))
        .join("[^/]+");
    return new RegExp(`^${body}$`);
}

/**
 * Why the files do not make the target's build, or undefined: each pattern must match exactly one of them, and each
 * file must match a pattern.
 */
export function membersProblem(target: Target, files: string[]): string | undefined {
    const patterns = memberPatterns(target).map((pattern) => ({ pattern, regExp: patternRegExp(pattern) }));
    for (const file of files) {
        if (!patterns.some(({ regExp }) => regExp.test(file))) return `${file} is not part of the ${target} build`;
    }
    for (const { pattern, regExp } of patterns) {
        const count = files.filter((file) => regExp.test(file)).length;
        if (count !== 1) return `${pattern} matches ${count} files, not one`;
    }
    return undefined;
}
