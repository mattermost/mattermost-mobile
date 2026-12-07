// Prints the lane check link. Not imported by the bundle: running the bundle must not print it.
import { e2eStatusTarget, laneReportURL } from "./report-url.ts";

const url = e2eStatusTarget(
    process.env.REPORTED ?? "",
    laneReportURL({
        useStaging: process.env.USE_STAGING_TEST_SYSTEM_IO === "true",
        repository: process.env.REPO ?? "",
        commitSha: process.env.COMMIT_SHA ?? "",
        runId: process.env.RUN_ID ?? "",
        runAttempt: process.env.RUN_ATTEMPT || "1",
        lane: process.env.LANE ?? "",
        refName: process.env.REF_NAME ?? "",
        prNumber: process.env.PR_NUMBER ?? "",
    }),
);
process.stdout.write(url);
