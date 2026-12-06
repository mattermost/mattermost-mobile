// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * Pure decisions for the Matterwick E2E workflow (.github/workflows/e2e-detox-pr.yml)
 * and for the v2 results job, which must not re-red a lane the maintainer waived.
 *
 * v2RunsThisBase matches TRUSTED in .github/actions/e2e-test-dispatch/src/common.ts:
 * the refs whose ci starts E2E Tests. A test compares the two.
 */

// Same expression as TRUSTED. Anchored: "release-2.40-extra" is not a v2 base.
const V2_BASE = /^(?:main|release-[0-9]+\.[0-9]+)$/;

// The marker e2e-override-status writes and looks for when a waiver is removed.
const OVERRIDE_MARKER = 'e2e overridden';

/**
 * The label only changes the decision for main, and for a release branch while
 * v2 is on. Feature-branch PRs are skipped before the label is read.
 * @param {boolean} v2Enabled
 * @param {string|null} baseRef
 * @returns {boolean}
 */
function readsOverrideLabel(v2Enabled, baseRef) {
    if (baseRef == null || baseRef === 'main') {
        return baseRef === 'main';
    }
    return v2Enabled === true && V2_BASE.test(baseRef);
}

/**
 * @param {object} input
 * @param {boolean} input.v2Enabled - vars.E2E_TEST_STACK_ENABLED === 'true'
 * @param {string|null} input.baseRef - PR base ref, or null when this run has no PR
 * @param {boolean} input.hasOverrideLabel - the PR carries E2E/Override
 * @returns {{override: boolean, skipReason: string, includeV2: boolean}}
 */
function resolveE2ePolicy({v2Enabled, baseRef, hasOverrideLabel}) {
    const enabled = v2Enabled === true;
    let override;
    let skipReason;

    // No pull request: a main or release dispatch, or a dispatch that never
    // resolved one. v2 owns main and release pushes, so stand down without
    // touching the lane contexts. Anything else keeps the old "run E2E" answer.
    if (baseRef == null) {
        if (enabled) {
            override = true;
            skipReason = 'v2-enabled';
        } else {
            override = false;
            skipReason = '';
        }
    } else if (baseRef !== 'main' && !(enabled && V2_BASE.test(baseRef))) {
        // Feature-branch PRs, and release-branch PRs while v2 is off. Matterwick
        // never ran those, and v2 does not run them either. Do not consult the
        // label: that was the behavior before v2, and both pipelines are idle.
        override = true;
        skipReason = 'non-main-base';
    } else if (hasOverrideLabel === true) {
        // A maintainer waiver beats the stand-down, including on a release
        // branch v2 would otherwise run. includeV2 stays true so the waiver
        // covers the lane contexts too.
        override = true;
        skipReason = 'override-label';
    } else if (enabled) {
        // main, or release-<major>.<minor> while v2 is on. v2 runs this and
        // posts its own lane results, so the stand-down must not waive them.
        override = true;
        skipReason = 'v2-enabled';
    } else {
        override = false;
        skipReason = '';
    }

    return {
        override,
        skipReason,
        includeV2: skipReason !== 'v2-enabled',
    };
}

/**
 * Whether post-e2e-override-status should write commit statuses.
 * A v2 stand-down on an untrusted run (a fork) must not turn the required
 * Matterwick checks green: v2's real results are on different contexts, and
 * a fork has no maintainer waiver.
 * @param {object} input
 * @param {boolean} input.override
 * @param {string} input.skipReason
 * @param {boolean} input.trusted - same-repo head, or a MAIN/MASTER/RELEASE dispatch
 * @param {string} input.runType
 * @returns {boolean}
 */
function shouldPostOverrideStatus({override, skipReason, trusted, runType}) {
    if (override !== true) {
        return false;
    }
    const kind = String(runType || '').toUpperCase();
    if (kind !== 'PR' && kind !== 'MAIN' && kind !== 'MASTER') {
        return false;
    }
    if (skipReason === 'v2-enabled' && trusted !== true) {
        return false;
    }
    return true;
}

/**
 * The status the v2 results job posts for one lane. A genuine pass is left
 * alone. Any other state while E2E/Override is set becomes success and keeps
 * the override marker, so a lane that finishes after the waiver cannot re-red
 * the check, and removing the label can still find what the waiver changed.
 * @param {string} state
 * @param {string} description
 * @param {boolean} override
 * @returns {{state: string, description: string}}
 */
function laneStatusUnderOverride(state, description, override) {
    if (override !== true || state === 'success') {
        return {state, description};
    }
    const suffix = ` - ${OVERRIDE_MARKER}`;
    const base = String(description || '').substring(0, Math.max(0, 140 - suffix.length));
    return {
        state: 'success',
        description: `${base}${suffix}`.substring(0, 140),
    };
}

module.exports = {
    OVERRIDE_MARKER,
    V2_BASE,
    laneStatusUnderOverride,
    readsOverrideLabel,
    resolveE2ePolicy,
    shouldPostOverrideStatus,
};
