export const LANES = ["detox-ios", "detox-ipad", "detox-android", "maestro-ios", "maestro-android"] as const;
export type Lane = (typeof LANES)[number];
export const SHA = /^[0-9a-f]{40}$/;
export const PR_NUMBER = /^[1-9][0-9]{0,6}$/;
export const TRUSTED = /^(?:main|release-[0-9]+\.[0-9]+)$/;
export const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const SERVER_IMAGE =
    /^((docker\.io|index\.docker\.io)\/)?(mattermost|mattermostdevelopment)\/mattermost-enterprise(-fips)?-edition:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

export interface Pull {
    number?: number;
    state?: string;
    changed_files?: number | null;
    head?: { sha?: string; ref?: string; repo?: { full_name?: string | null } | null };
    base?: { ref?: string };
}

export function isLane(name: string): name is Lane {
    return (LANES as readonly string[]).includes(name);
}

/** The first lane token start should refuse, including an empty one from a trailing comma. */
export function firstBadLane(raw: string): string | undefined {
    for (const name of raw.split(",")) {
        if (!isLane(name)) return name;
    }
    return undefined;
}

export function repoPath(repo: string): string {
    const [owner, name] = repo.split("/");
    if (!owner || !name || repo.split("/").length !== 2)
        throw new Error("refusing to call GitHub without a repository");
    return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}
