// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {buildSsoCallbackUrl, parseSsoCallbackQuery, s256Challenge, withCallbackServer} from './sso_callback';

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

describe('parseSsoCallbackQuery', () => {
    it('should return the decoded parameters of the callback', () => {
        assert.deepEqual(
            parseSsoCallbackQuery('mmauthbeta://callback?MMAUTHTOKEN=abc&srv=https%3A%2F%2Fexample.com'),
            {MMAUTHTOKEN: 'abc', srv: 'https://example.com'},
        );
    });

    it('should return no parameters for a link without a query', () => {
        assert.deepEqual(parseSsoCallbackQuery('mmauthbeta://callback'), {});
    });
});

describe('withCallbackServer', () => {
    it('should replace only the srv parameter with the server the app uses', () => {
        assert.equal(
            withCallbackServer('mmauthbeta://callback?MMAUTHTOKEN=abc&srv=http%3A%2F%2Flocalhost%3A8065&MMCSRF=x', 'http://10.0.2.2:8065'),
            'mmauthbeta://callback?MMAUTHTOKEN=abc&srv=http%3A%2F%2F10.0.2.2%3A8065&MMCSRF=x',
        );
    });

    it('should leave a link without srv unchanged', () => {
        assert.equal(withCallbackServer('mmauthbeta://callback?MMAUTHTOKEN=abc', 'http://10.0.2.2:8065'), 'mmauthbeta://callback?MMAUTHTOKEN=abc');
    });
});

describe('s256Challenge', () => {
    it('should match the example of RFC 7636', () => {
        assert.equal(s256Challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    });
});
