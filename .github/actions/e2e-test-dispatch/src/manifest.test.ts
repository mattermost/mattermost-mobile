import assert from "node:assert/strict";
import { test } from "node:test";
import { TARGETS } from "./build.ts";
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
