// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {describe, it} = require('node:test');

const {
    OVERRIDE_MARKER,
    V2_BASE,
    laneStatusUnderOverride,
    readsOverrideLabel,
    resolveE2ePolicy,
    shouldPostOverrideStatus,
} = require('./resolve-e2e-policy');

describe('V2_BASE', () => {
    it('should be the same ref pattern v2 uses to decide a branch is trusted', () => {
        const source = fs.readFileSync(
            path.join(__dirname, '../../.github/actions/e2e-test-dispatch/src/common.ts'),
            'utf8',
        );
        const match = source.match(/export const TRUSTED = (\/.*\/);/);
        assert.ok(match, 'TRUSTED regex not found');
        assert.equal(match[1], V2_BASE.toString());
    });
});

describe('readsOverrideLabel', () => {
    it('should read the label for main, and for a release branch only while v2 is on', () => {
        assert.equal(readsOverrideLabel(false, 'main'), true);
        assert.equal(readsOverrideLabel(true, 'main'), true);
        assert.equal(readsOverrideLabel(true, 'release-2.40'), true);
        assert.equal(readsOverrideLabel(false, 'release-2.40'), false);
        assert.equal(readsOverrideLabel(true, 'feature'), false);
        assert.equal(readsOverrideLabel(true, null), false);
    });
});

describe('resolveE2ePolicy', () => {
    it('should run Matterwick E2E when v2 is off and the PR targets main', () => {
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: false,
            baseRef: 'main',
            hasOverrideLabel: false,
        }), {override: false, skipReason: '', includeV2: true});
    });

    it('should keep a maintainer waiver when v2 is off', () => {
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: false,
            baseRef: 'main',
            hasOverrideLabel: true,
        }), {override: true, skipReason: 'override-label', includeV2: true});
    });

    it('should skip a PR that does not target main when v2 is off, without reading the label', () => {
        for (const baseRef of ['release-2.40', 'feature', 'release-2.40.1']) {
            assert.deepEqual(resolveE2ePolicy({
                v2Enabled: false,
                baseRef,
                hasOverrideLabel: true,
            }), {override: true, skipReason: 'non-main-base', includeV2: true});
        }
    });

    it('should stand down a main PR when v2 is on and let the lane results stand', () => {
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: true,
            baseRef: 'main',
            hasOverrideLabel: false,
        }), {override: true, skipReason: 'v2-enabled', includeV2: false});
    });

    it('should stand down a release-branch PR the same way, and still honor E2E/Override', () => {
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: true,
            baseRef: 'release-2.40',
            hasOverrideLabel: false,
        }), {override: true, skipReason: 'v2-enabled', includeV2: false});
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: true,
            baseRef: 'release-2.40',
            hasOverrideLabel: true,
        }), {override: true, skipReason: 'override-label', includeV2: true});
    });

    it('should not treat a near-miss release ref as a v2 base', () => {
        for (const baseRef of ['release-2.40.1', 'release-2.40-rc1', 'Release-2.40', 'main-extra']) {
            assert.equal(resolveE2ePolicy({
                v2Enabled: true,
                baseRef,
                hasOverrideLabel: false,
            }).skipReason, 'non-main-base');
        }
    });

    it('should stand down a dispatch that has no PR when v2 is on', () => {
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: true,
            baseRef: null,
            hasOverrideLabel: false,
        }), {override: true, skipReason: 'v2-enabled', includeV2: false});
        assert.deepEqual(resolveE2ePolicy({
            v2Enabled: false,
            baseRef: null,
            hasOverrideLabel: false,
        }), {override: false, skipReason: '', includeV2: true});
    });

    it('should ignore a stringly-typed v2 flag', () => {
        assert.equal(resolveE2ePolicy({
            v2Enabled: 'true',
            baseRef: 'main',
            hasOverrideLabel: false,
        }).override, false);
    });
});

describe('shouldPostOverrideStatus', () => {
    it('should post a real waiver for PR, MAIN and MASTER only', () => {
        for (const runType of ['PR', 'MAIN', 'MASTER', 'pr']) {
            assert.equal(shouldPostOverrideStatus({
                override: true,
                skipReason: 'override-label',
                runType,
            }), true);
        }
        assert.equal(shouldPostOverrideStatus({
            override: true,
            skipReason: 'non-main-base',
            runType: 'PR',
        }), true);
        assert.equal(shouldPostOverrideStatus({
            override: true,
            skipReason: 'override-label',
            runType: 'RELEASE',
        }), false);
        assert.equal(shouldPostOverrideStatus({
            override: false,
            skipReason: '',
            runType: 'PR',
        }), false);
    });

    it('should not post commit statuses when the test stack stands Matterwick down', () => {
        for (const runType of ['PR', 'MAIN', 'MASTER', 'RELEASE']) {
            assert.equal(shouldPostOverrideStatus({
                override: true,
                skipReason: 'v2-enabled',
                trusted: true,
                runType,
            }), false);
        }
    });
});

describe('laneStatusUnderOverride', () => {
    it('should leave a passing lane alone', () => {
        assert.deepEqual(
            laneStatusUnderOverride('success', 'Mobile E2E on e2e-test-stack (detox-ios): passed', true),
            {state: 'success', description: 'Mobile E2E on e2e-test-stack (detox-ios): passed'},
        );
    });

    it('should post a waived failure as success and keep the override marker', () => {
        const result = laneStatusUnderOverride('failure', 'Mobile E2E on e2e-test-stack (detox-ios): failed', true);
        assert.equal(result.state, 'success');
        assert.equal(result.description.endsWith(` - ${OVERRIDE_MARKER}`), true);
        assert.ok(result.description.length <= 140);
    });

    it('should keep the marker when the description is already at the status limit', () => {
        const result = laneStatusUnderOverride('error', 'x'.repeat(200), true);
        assert.equal(result.description.length, 140);
        assert.equal(result.description.endsWith(` - ${OVERRIDE_MARKER}`), true);
    });

    it('should post the real result when the label is not set', () => {
        assert.deepEqual(
            laneStatusUnderOverride('failure', 'failed', false),
            {state: 'failure', description: 'failed'},
        );
    });
});
