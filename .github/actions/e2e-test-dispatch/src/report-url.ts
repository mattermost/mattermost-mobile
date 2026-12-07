// The lane report link Test System IO's dispatch-begin action posts
// (mattermost-test-system-io .github/actions/test-system-io-dispatch-begin/src/report_url.ts).
// A check that uses the Actions run or job URL instead lands the reviewer on the workflow, not the report.

export const PRODUCTION_REPORT_URL = "https://test-io.test.mattermost.com";
export const STAGING_REPORT_URL = "https://staging-test-io.test.mattermost.com";

export function encodeBranchPathSegment(branch: string): string {
    return (branch || "main")
        .replace(/^refs\/heads\//, "")
        .replace(/^refs\/tags\//, "")
        .replace(/\//g, "~");
}

export interface ReportIdentity {
    useStaging: boolean;
    repository: string;
    commitSha: string;
    runId: string;
    runAttempt: string;
    lane: string;
    refName: string;
    prNumber: string;
}

/** The report page for one lane. A pull request is grouped under pr-<number>, as the lane's begin step does. */
export function laneReportURL(c: ReportIdentity): string {
    const base = c.useStaging ? STAGING_REPORT_URL : PRODUCTION_REPORT_URL;
    const repo = encodeURIComponent((c.repository || "").split("/").pop() || c.repository);
    const branch = encodeURIComponent(encodeBranchPathSegment(c.prNumber ? `pr-${c.prNumber}` : c.refName));
    const shortSha = (c.commitSha || "").slice(0, 7);
    const name = encodeURIComponent(c.lane);
    const attempt = encodeURIComponent(c.runAttempt || "1");
    return (
        `${base}/reports/${repo}/${branch}/${shortSha}/${name}` +
        `?gh_run_id=${encodeURIComponent(c.runId)}&gh_run_attempt=${attempt}`
    );
}

/** True for the Actions run or job page a status used to link by default. */
export function isActionsTarget(url: string): boolean {
    return /\/actions\/(?:runs|jobs)\//.test(url);
}

/**
 * The link a lane check should open. The begin or summary action's report URL wins.
 * An empty value, or the Actions run/job URL, is replaced with the report page.
 */
export function e2eStatusTarget(reported: string, constructed: string): string {
    const url = reported.trim();
    if (url && url !== "null" && !isActionsTarget(url)) return url;
    return constructed;
}
