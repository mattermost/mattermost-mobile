// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

const assert = require('node:assert/strict');
const {describe, it} = require('node:test');

const {statusOwner, mayWriteStatus, ownedTarget, readEnv, laneDescription} = require('./prime-failure-status');

const REPO = 'mattermost/mattermost-mobile';
const CONTEXT = 'e2e-test/detox-ios-iphone-17-pro';
const runUrl = (id) => `https://github.com/${REPO}/actions/runs/${id}`;

describe('prime-failure-status', () => {
    it('should read the owner from a github.com run url and from the toolkit query', () => {
        assert.deepEqual(statusOwner(runUrl('42'), REPO), {run: '42', attempt: '1'});
        const owned = `${runUrl('42')}?status_run_id=42&status_run_attempt=3`;
        assert.deepEqual(statusOwner(owned, REPO), {run: '42', attempt: '3'});
        assert.equal(statusOwner('https://example.com/not-a-run', REPO), null);
        assert.equal(statusOwner(runUrl('42'), 'other/repo'), null);
        assert.equal(statusOwner(`${runUrl('50')}/job/9`, REPO), null);
        assert.deepEqual(statusOwner(`${runUrl('50')}/job/9?status_run_id=50&status_run_attempt=2`, REPO), {
            run: '50',
            attempt: '2',
        });
    });

    it('should allow the first status and a pending status this run owns', () => {
        const us = {context: CONTEXT, repository: REPO, runId: '50', attempt: '1'};
        assert.equal(mayWriteStatus([], us), true);
        assert.equal(mayWriteStatus([{context: CONTEXT, target_url: runUrl('50'), state: 'pending'}], us), true);
    });

    it('should allow a rerun to claim a label reset that has no owner', () => {
        const us = {context: CONTEXT, repository: REPO, runId: '50', attempt: '1'};
        assert.equal(mayWriteStatus([{
            context: CONTEXT,
            state: 'pending',
            target_url: '',
            description: 'E2E/Override removed — re-run E2E for a real result',
        }], us), true);
        assert.equal(mayWriteStatus([{
            context: CONTEXT,
            state: 'pending',
            target_url: null,
            description: 'E2E/Verified removed — re-run E2E for a real result',
        }], us), true);
    });

    it('should allow a re-run to replace a pending status that does not record its attempt', () => {
        const us = {context: CONTEXT, repository: REPO, runId: '50', attempt: '2'};
        assert.equal(mayWriteStatus([{context: CONTEXT, target_url: runUrl('50')}], us), true);
    });

    it('should refuse a newer run, a newer attempt, and an owner it cannot read', () => {
        const us = {context: CONTEXT, repository: REPO, runId: '50', attempt: '1'};
        assert.equal(mayWriteStatus([{context: CONTEXT, target_url: runUrl('60')}], us), false);
        const newerAttempt = `${runUrl('50')}?status_run_id=50&status_run_attempt=2`;
        assert.equal(mayWriteStatus([
            {context: CONTEXT, target_url: runUrl('50')},
            {context: CONTEXT, target_url: newerAttempt},
        ], us), false);
        assert.equal(mayWriteStatus([{context: CONTEXT, target_url: 'https://example.com/manual'}], us), false);
        assert.equal(mayWriteStatus([{
            context: CONTEXT,
            state: 'pending',
            target_url: null,
            description: 'E2E/Verified removed — re-run E2E for a real result',
        }, {context: CONTEXT, target_url: runUrl('60')}], us), false);
        assert.equal(mayWriteStatus([{context: 'e2e-test/other', target_url: runUrl('90')}], us), true);
    });

    it('should add this run to the actions url and reject any other target', () => {
        const owned = new URL(ownedTarget(runUrl('50'), REPO, '50', '2'));
        assert.equal(owned.searchParams.get('status_run_id'), '50');
        assert.equal(owned.searchParams.get('status_run_attempt'), '2');
        assert.equal(owned.pathname, `/${REPO}/actions/runs/50`);
        assert.throws(() => ownedTarget('https://example.com/actions/runs/50', REPO, '50', '1'));
        assert.throws(() => ownedTarget(runUrl('99'), REPO, '50', '1'));
    });

    it('should name a pending status as running and a pre-triage status as failed', () => {
        assert.equal(laneDescription('detox-ios', 'pending'), 'Mobile E2E on e2e-test-stack (detox-ios): running');
        assert.equal(laneDescription('detox-ios', 'failure'), 'Mobile E2E on e2e-test-stack (detox-ios): failed');
        assert.ok(laneDescription('maestro-android', 'pending').length <= 140);
    });

    it('should refuse an unexpected sha, context, or lane before any request', () => {
        const env = {
            REPO,
            COMMIT_SHA: 'a'.repeat(40),
            CONTEXT,
            LANE: 'detox-ios',
            TARGET_URL: runUrl('50'),
            GITHUB_RUN_ID: '50',
            GITHUB_RUN_ATTEMPT: '1',
        };
        assert.deepEqual(readEnv(env).sha, 'a'.repeat(40));
        assert.throws(() => readEnv({...env, COMMIT_SHA: '$(curl)'}));
        assert.throws(() => readEnv({...env, CONTEXT: 'ci/circleci'}));
        assert.throws(() => readEnv({...env, LANE: 'detox-ios;rm'}));
    });
});
