// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {buildSsoCallbackUrl} from './sso_callback';

describe('buildSsoCallbackUrl', () => {
    it('should join the scheme, the callback path and the query', () => {
        assert.equal(
            buildSsoCallbackUrl('mmauthbeta://', 'MMAUTHTOKEN=abc&srv=https%3A%2F%2Fexample.com'),
            'mmauthbeta://callback?MMAUTHTOKEN=abc&srv=https%3A%2F%2Fexample.com',
        );
    });

    it('should not repeat a question mark the caller already added', () => {
        assert.equal(buildSsoCallbackUrl('mmauthbeta://', '?login_code=1'), 'mmauthbeta://callback?login_code=1');
    });
});
