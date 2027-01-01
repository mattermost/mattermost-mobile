export const LANES = ["detox-ios", "detox-ipad", "detox-android", "maestro-ios", "maestro-android"] as const;
export type Lane = (typeof LANES)[number];
/**
 * The lanes a pull request runs, to keep its E2E under about 30 minutes: Android in full and a deterministic subset of
 * iOS. Main and release branches run every lane. A hand run runs the lanes it names; e2e-test-ci.yml sizes any run that has
 * a pr_number like a pull request, so full coverage of a commit is a hand run from main with no pr_number.
 */
export const PR_LANES: readonly Lane[] = ["detox-ios", "detox-android"];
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

export type AndroidDevice = { avd: string; apiLevel: string };

const PIXEL: AndroidDevice = { avd: "detox_pixel_8", apiLevel: "35" };

/**
 * The Android lanes' emulator, which E2E Tests passes to their templates; the Android templates create the AVD
 * <avd>_api_<level>. The iOS lanes have none here: their templates read the simulator and iOS version from the commit
 * under test's detox/.detoxrc.json (ios.simulator, ios.ipad), so bumping iOS never changes this action.
 */
export const LANE_DEVICE: Partial<Record<Lane, AndroidDevice>> = {
    "detox-android": PIXEL,
    "maestro-android": PIXEL,
};

/** The device a lane's status description names: "Pixel 8 (API 35)"; empty for an iOS lane, whose template reports it. */
export function deviceName(lane: Lane): string {
    const device = LANE_DEVICE[lane];
    if (!device) return "";
    const model = device.avd.replace(/^detox_/, "").replace(/_/g, " ");
    return `${model.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())} (API ${device.apiLevel})`;
}

/**
 * Lane and device, for a commit status description. An iOS lane's device is known once its template has read
 * detox/.detoxrc.json, so pass it as ios; without it the label is the lane.
 * The context stays laneContext.
 */
export function laneLabel(lane: Lane, ios = ""): string {
    const device = deviceName(lane) || ios;
    return device ? `${lane}, ${device}` : lane;
}

/** The lane's commit status. These are the required checks: e2e-test/detox-ios, e2e-test/detox-ipad, and so on. */
export function laneContext(lane: Lane): string {
    return `e2e-test/${lane}`;
}

/** The template inputs that pick the lane's device: the Android emulator; none for an iOS lane. */
export function deviceInputs(lane: Lane): Record<string, string> {
    const device = LANE_DEVICE[lane];
    return device ? { android_avd_name: device.avd, android_api_level: device.apiLevel } : {};
}

export function repoPath(repo: string): string {
    const [owner, name] = repo.split("/");
    if (!owner || !name || repo.split("/").length !== 2)
        throw new Error("refusing to call GitHub without a repository");
    return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}
