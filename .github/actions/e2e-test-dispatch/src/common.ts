import detoxrc from "../../../../detox/.detoxrc.json" with { type: "json" };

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

export type Device =
    { platform: "ios"; name: string; os: string } | { platform: "android"; avd: string; apiLevel: string };

/** The iPhone and iPad are detox/.detoxrc.json's ios.simulator and ios.ipad: bump the iOS version there. */
function detoxrcDevice(key: "ios.simulator" | "ios.ipad"): Device {
    const { type, os } = detoxrc.devices[key].device;
    return { platform: "ios", name: type, os };
}
const IPHONE = detoxrcDevice("ios.simulator");
const PIXEL: Device = { platform: "android", avd: "detox_pixel_8", apiLevel: "35" };

/**
 * Each lane's simulator or emulator. E2E Tests passes it to the lane's template. The commit status keeps the
 * required name (laneContext); the device is only in the description. detox-ios and maestro-ios match
 * detox/.detoxrc.json's ios.simulator; the Android templates create the AVD <avd>_api_<level>.
 */
export const LANE_DEVICE: Record<Lane, Device> = {
    "detox-ios": IPHONE,
    "detox-ipad": detoxrcDevice("ios.ipad"),
    "detox-android": PIXEL,
    "maestro-ios": IPHONE,
    "maestro-android": PIXEL,
};

const slug = (text: string) =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

/** iphone-18-pro, ipad-pro-13-inch-m5, pixel-8-api-35. */
export function deviceSlug(device: Device): string {
    if (device.platform === "ios") return slug(device.name);
    return `${slug(device.avd.replace(/^detox_/, ""))}-api-${device.apiLevel}`;
}

/** The device a lane's status description names: "iPhone 18 Pro", "Pixel 8 (API 35)". */
export function deviceName(lane: Lane): string {
    const device = LANE_DEVICE[lane];
    if (device.platform === "ios") return device.name;
    const model = device.avd.replace(/^detox_/, "").replace(/_/g, " ");
    return `${model.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())} (API ${device.apiLevel})`;
}

/** Lane and device, for a commit status description. The context stays laneContext. */
export function laneLabel(lane: Lane): string {
    return `${lane}, ${deviceName(lane)}`;
}

/** The lane's commit status. These are the required checks: e2e-test/detox-ios, e2e-test/detox-ipad, and so on. */
export function laneContext(lane: Lane): string {
    return `e2e-test/${lane}`;
}

/** The template inputs that pick the lane's device. */
export function deviceInputs(lane: Lane): Record<string, string> {
    const device = LANE_DEVICE[lane];
    if (device.platform === "ios") return { ios_device_name: device.name, ios_device_os_name: device.os };
    return { android_avd_name: device.avd, android_api_level: device.apiLevel };
}

export function repoPath(repo: string): string {
    const [owner, name] = repo.split("/");
    if (!owner || !name || repo.split("/").length !== 2)
        throw new Error("refusing to call GitHub without a repository");
    return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}
