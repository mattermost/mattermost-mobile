import assert from "node:assert/strict";
import { test } from "node:test";
import { e2eStatusTarget, laneReportURL } from "./report-url.ts";

const SHA = "a".repeat(40);

test("a pull request lane links to its Test System IO report, not an Actions run", () => {
    const url = laneReportURL({
        useStaging: false,
        repository: "mattermost/mattermost-mobile",
        commitSha: SHA,
        runId: "123",
        runAttempt: "2",
        lane: "detox-ios",
        refName: "feature/thing",
        prNumber: "4",
    });
    assert.equal(
        url,
        "https://test-io.test.mattermost.com/reports/mattermost-mobile/pr-4/aaaaaaa/detox-ios?gh_run_id=123&gh_run_attempt=2",
    );
});

test("a branch run uses that ref, and staging when asked", () => {
    const url = laneReportURL({
        useStaging: true,
        repository: "mattermost/mattermost-mobile",
        commitSha: SHA,
        runId: "9",
        runAttempt: "1",
        lane: "maestro-android",
        refName: "release-2.40",
        prNumber: "",
    });
    assert.equal(
        url,
        "https://staging-test-io.test.mattermost.com/reports/mattermost-mobile/release-2.40/aaaaaaa/maestro-android?gh_run_id=9&gh_run_attempt=1",
    );
});

test("a reported Test System IO URL is kept and an Actions URL is not", () => {
    const constructed =
        "https://test-io.test.mattermost.com/reports/mattermost-mobile/main/aaaaaaa/detox-ios?gh_run_id=1&gh_run_attempt=1";
    const report = `${constructed}&gid=abc`;
    assert.equal(e2eStatusTarget(report, constructed), report);
    assert.equal(
        e2eStatusTarget("https://github.com/mattermost/mattermost-mobile/actions/runs/1", constructed),
        constructed,
    );
    assert.equal(
        e2eStatusTarget("https://github.com/mattermost/mattermost-mobile/actions/runs/1/job/2", constructed),
        constructed,
    );
    assert.equal(e2eStatusTarget("", constructed), constructed);
    assert.equal(e2eStatusTarget("null", constructed), constructed);
});
