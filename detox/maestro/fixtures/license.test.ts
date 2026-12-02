// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {ensureEnterpriseLicense, type LicenseRequest} from './license';

const LICENSE_PATH = 'GET /api/v4/license/client?format=old';
const TRIAL_PATH = 'POST /api/v4/trial-license';

/** Answers the licence read with `license`, or rejects it with `error`; records every call. */
const fakeRequest = (answer: {license?: Record<string, string>; error?: string}) => {
    const calls: string[] = [];
    const request: LicenseRequest = async (method, urlPath) => {
        calls.push(`${method} ${urlPath}`);
        if (`${method} ${urlPath}` === LICENSE_PATH) {
            if (answer.error) {
                throw new Error(answer.error);
            }
            return answer.license;
        }
        return {};
    };
    return {request, calls};
};

const unlicensedAnswers = [
    ['an unlicensed server', {license: {IsLicensed: 'false'}}],
    ['an Entry licence', {license: {IsLicensed: 'true', SkuShortName: 'entry'}}],
    ['a licence read that fails', {error: '[seed] HTTP 503 on GET /api/v4/license/client?format=old: unavailable'}],
] as const;

describe('ensureEnterpriseLicense', () => {
    it('should accept a paid licence without requesting a trial', async () => {
        for (const requirePaid of [true, false]) {
            const {request, calls} = fakeRequest({license: {IsLicensed: 'true', SkuShortName: 'advanced'}});
            // eslint-disable-next-line no-await-in-loop
            await ensureEnterpriseLicense(request, 'token', {requirePaid});
            assert.deepEqual(calls, [LICENSE_PATH]);
        }
    });

    for (const [label, answer] of unlicensedAnswers) {
        it(`should fail on ${label} without requesting a trial when a paid licence is required`, async () => {
            const {request, calls} = fakeRequest(answer);
            await assert.rejects(ensureEnterpriseLicense(request, 'token', {requirePaid: true}), /no trial licence is requested/);
            assert.deepEqual(calls, [LICENSE_PATH]);
        });

        it(`should request a trial on ${label} for legacy callers`, async () => {
            const {request, calls} = fakeRequest(answer);
            await ensureEnterpriseLicense(request, 'token', {requirePaid: false});
            assert.deepEqual(calls, [LICENSE_PATH, TRIAL_PATH]);
        });
    }
});
