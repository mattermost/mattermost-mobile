// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * Post this run's lane status, or report whether this run may write it.
 * `--pending` posts the setup "running" status. The default posts the failure
 * that lets triage replace a pending status. Both refuse a newer owner.
 *
 * The caller holds `e2e-status-write-<sha>` with cancel-in-progress false
 * across this read and write. That group is shared with triage, the lane
 * status, and the label manager, so the check and the post cannot interleave.
 *
 * The toolkit refuses operation "triage" while the lane status is still
 * pending, and it refuses to overwrite a status whose owner it cannot read or
 * a status a newer run already owns. Setup leaves the lane pending. This posts
 * a failure owned by this run and attempt, and it does not post when a newer
 * run owns the context.
 *
 * `--may-write` does not post. It exits 0 when this run may write, 2 when a
 * newer or unknown owner holds the context, and 1 when the check itself fails.
 * Callers leave the status on any non-zero exit.
 */

const {execFileSync} = require('node:child_process');

const POSITIVE = /^[1-9]\d*$/;
const SHA = /^[0-9a-f]{40}$/;
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const CONTEXT_NAME = /^e2e-test\/[a-z0-9-]+$/;
const LANE_NAME = /^[a-z0-9-]+$/;

/**
 * The run and attempt that own a status URL. Same rules as the toolkit's
 * statusOwner: query params win, otherwise a github.com actions run path.
 *
 * @param {string|null|undefined} target
 * @param {string} repository
 * @returns {{run: string, attempt: string}|null}
 */
function statusOwner(target, repository) {
    try {
        const url = new URL(String(target));
        const path = url.pathname.match(/^\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)(?:\/attempts\/(\d+))?\/?$/);
        const fromPath = path && url.hostname === 'github.com' && path[1] === repository;
        const run = url.searchParams.get('status_run_id') || (fromPath ? path[2] : url.searchParams.get('gh_run_id'));
        const attempt = url.searchParams.get('status_run_attempt') || path?.[3] || url.searchParams.get('gh_run_attempt') || '1';
        if (!POSITIVE.test(String(run || '')) || !POSITIVE.test(String(attempt || ''))) {
            return null;
        }
        return {run: String(run), attempt: String(attempt)};
    } catch {
        return null;
    }
}

/**
 * @param {{run: string, attempt: string}} a
 * @param {{run: string, attempt: string}} b
 * @returns {number} 1 when a is newer, -1 when b is newer, 0 when equal
 */
function compareOwners(a, b) {
    for (const key of ['run', 'attempt']) {
        if (BigInt(a[key]) !== BigInt(b[key])) {
            return BigInt(a[key]) > BigInt(b[key]) ? 1 : -1;
        }
    }
    return 0;
}

/**
 * Whether this run may write `context`. False when the latest status has no
 * readable owner, unless that status is a deliberate E2E/Override or
 * E2E/Verified reset, or when any status on the context belongs to a newer run.
 *
 * @param {{context?: string, target_url?: string|null}[]} statuses newest first, as GitHub returns them
 * @param {{context: string, repository: string, runId: string, attempt: string}} owner
 * @returns {boolean}
 */
const LABEL_RESET = new Set([
    'E2E/Override removed — re-run E2E for a real result',
    'E2E/Verified removed — re-run E2E for a real result',
]);

/** A pending status the label manager posts with no link when a waiver is removed. */
function isLabelReset(row) {
    return row?.state === 'pending' && LABEL_RESET.has(String(row.description || ''));
}

function mayWriteStatus(statuses, owner) {
    const lane = (statuses || []).filter((row) => row && row.context === owner.context);
    if (!lane.length) {
        return true;
    }
    const us = {run: String(owner.runId), attempt: String(owner.attempt)};
    if (!statusOwner(lane[0].target_url, owner.repository) && !isLabelReset(lane[0])) {
        return false;
    }
    return !lane.some((row) => {
        const prior = statusOwner(row.target_url, owner.repository);
        return prior && compareOwners(prior, us) > 0;
    });
}

/**
 * The actions run URL with the owner query the toolkit reads.
 *
 * @param {string} target
 * @param {string} repository
 * @param {string} runId
 * @param {string} attempt
 * @returns {string}
 */
function ownedTarget(target, repository, runId, attempt) {
    const url = new URL(target);
    const path = `/${repository}/actions/runs/${runId}`;
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.pathname !== path) {
        throw new Error('target url is not this run');
    }
    url.searchParams.set('status_run_id', runId);
    url.searchParams.set('status_run_attempt', attempt);
    return url.href;
}

/**
 * @param {string} repo
 * @param {string} sha
 * @returns {{context?: string, target_url?: string|null}[]}
 */
function fetchStatuses(repo, sha) {
    const all = [];
    for (let page = 1; page <= 100; page++) {
        const out = execFileSync('gh', [
            'api',
            `repos/${repo}/commits/${sha}/statuses?per_page=100&page=${page}`,
        ], {encoding: 'utf8'});
        const batch = JSON.parse(out);
        if (!Array.isArray(batch)) {
            throw new Error('GitHub status history was not a list');
        }
        all.push(...batch);
        if (batch.length < 100) {
            return all;
        }
    }
    throw new Error('GitHub status history was truncated');
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {{repo: string, sha: string, context: string, lane: string, target: string, runId: string, attempt: string}}
 */
function readEnv(env) {
    const repo = env.REPO || '';
    const sha = env.COMMIT_SHA || '';
    const context = env.CONTEXT || '';
    const lane = env.LANE || '';
    const target = env.TARGET_URL || '';
    const runId = env.GITHUB_RUN_ID || '';
    const attempt = env.GITHUB_RUN_ATTEMPT || '';
    if (!REPO_NAME.test(repo) || !SHA.test(sha) || !CONTEXT_NAME.test(context) || !LANE_NAME.test(lane)) {
        throw new Error('refusing to post a status with an unexpected repository, sha, context, or lane');
    }
    if (!POSITIVE.test(runId) || !POSITIVE.test(attempt)) {
        throw new Error('refusing to post a status without this run id and attempt');
    }
    return {repo, sha, context, lane, target, runId, attempt};
}

/**
 * The lane status text. Pending is "running"; the pre-triage write is "failed".
 * GitHub drops anything past 140 characters.
 *
 * @param {string} lane
 * @param {'pending'|'failure'} state
 * @returns {string}
 */
function laneDescription(lane, state) {
    const tail = state === 'pending' ? 'running' : 'failed';
    const description = `Mobile E2E on e2e-test-stack (${lane}): ${tail}`;
    if (description.length > 140) {
        throw new Error('status description is longer than 140 characters');
    }
    return description;
}

/**
 * Post `state` for this run, or leave the context alone when a newer run owns it.
 * Callers hold the `e2e-status-write-<sha>` concurrency group across this
 * read and write, so another writer cannot land a status in between.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {'pending'|'failure'} state
 */
function postOwned(env, state) {
    const input = readEnv(env);
    const statuses = fetchStatuses(input.repo, input.sha);
    const owner = {context: input.context, repository: input.repo, runId: input.runId, attempt: input.attempt};
    if (!mayWriteStatus(statuses, owner)) {
        console.log(`status ${input.context} belongs to a newer run or has no known owner; not posting`);
        return;
    }
    const target = ownedTarget(input.target, input.repo, input.runId, input.attempt);
    const description = laneDescription(input.lane, state);
    execFileSync('gh', [
        'api', '--method', 'POST', `repos/${input.repo}/statuses/${input.sha}`,
        '-f', `state=${state}`,
        '-f', `context=${input.context}`,
        '-f', `description=${description}`,
        '-f', `target_url=${target}`,
    ], {stdio: 'ignore'});
    console.log(`status ${input.context}: ${state}`);
}

function checkMayWrite(env) {
    const input = readEnv(env);
    const statuses = fetchStatuses(input.repo, input.sha);
    const owner = {context: input.context, repository: input.repo, runId: input.runId, attempt: input.attempt};
    if (!mayWriteStatus(statuses, owner)) {
        console.log(`status ${input.context} belongs to a newer run or has no known owner; leaving it`);
        process.exit(2);
    }
}

function main() {
    try {
        if (process.argv.includes('--may-write')) {
            checkMayWrite(process.env);
            return;
        }
        postOwned(process.env, process.argv.includes('--pending') ? 'pending' : 'failure');
    } catch (error) {
        console.error(`prime-failure-status: ${error instanceof Error ? error.message : 'failed'}`);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = {statusOwner, compareOwners, mayWriteStatus, ownedTarget, readEnv, laneDescription};
