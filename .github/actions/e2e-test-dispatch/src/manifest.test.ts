import assert from "node:assert/strict";
import { test } from "node:test";
import { TARGETS } from "./build.ts";
import manifest from "../builds-manifest.json" with { type: "json" };
import { BUILD_NAME_OF, memberPatterns, membersProblem, patternRegExp } from "./manifest.ts";

test("a * matches one or more characters of a file name, never a /", () => {
    const pattern = patternRegExp("android/app/build/outputs/apk/release/*.apk");
    assert.ok(pattern.test("android/app/build/outputs/apk/release/app-release.apk"));
    assert.ok(!pattern.test("android/app/build/outputs/apk/release/.apk"));
    assert.ok(!pattern.test("android/app/build/outputs/apk/release/sub/app.apk"));
    assert.ok(!pattern.test("android/app/build/outputs/apk/release/app.apk.sig"));
    assert.ok(!pattern.test("androidXapp/build/outputs/apk/release/app.apk"));
});

test("every target has a build name and members", () => {
    assert.equal(Object.keys(BUILD_NAME_OF).length, TARGETS.length);
    for (const target of TARGETS) assert.ok(memberPatterns(target).length > 0);
});

test("membersProblem wants each pattern matched by exactly one file and no other", () => {
    assert.equal(membersProblem("ios", ["Mattermost-simulator-arm64.app.zip"]), undefined);
    assert.match(membersProblem("ios", []) ?? "", /matches 0 files/);
    assert.match(membersProblem("ios", ["a.app.zip"]) ?? "", /not part of the ios build/);
});

test("builds-manifest.json is what the shared cache's manifest accepts: its three builds, relative members, one * in a last segment", () => {
    assert.deepEqual(Object.keys(manifest).sort(), [
        "android-debug-build",
        "android-release-build",
        "ios-simulator-build",
    ]);
    for (const members of Object.values(manifest)) {
        assert.ok(members.length > 0);
        for (const member of members) {
            assert.ok(!member.startsWith("/") && !member.split("/").includes(".."), member);
            const stars = member.split("*").length - 1;
            assert.ok(
                stars === 0 ||
                    (stars === 1 &&
                        !member.slice(member.lastIndexOf("/")).startsWith("*/") &&
                        !member.split("/").slice(0, -1).join("/").includes("*")),
                member,
            );
        }
    }
});
