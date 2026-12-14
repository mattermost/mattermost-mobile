// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {findInviteToken} from './sso_invite';

describe('findInviteToken', () => {
    it('should read the token of the join link in a text email', () => {
        const body = 'Join now ( https://mm.example.com/signup_user_complete/?d=%7B%22name%22%3A%22t%22%7D&t=abc123XYZ )\nWhat is Mattermost?';
        assert.equal(findInviteToken(body), 'abc123XYZ');
    });

    it('should read the token of the join link in an HTML email', () => {
        const body = '<a href="https://mm.example.com/signup_user_complete/?d=%7B%7D&amp;t=tok42">Join now</a>';
        assert.equal(findInviteToken(body), 'tok42');
    });

    it('should return nothing when the email has no join link', () => {
        assert.equal(findInviteToken('Reset password ( https://mm.example.com/reset_password_complete?token=zzz )'), undefined);
    });
});
