// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {decodeHtmlEntities, findMetaRefreshUrl, parseForm} from './sso_keycloak_html';

describe('decodeHtmlEntities', () => {
    it('should leave numeric entities outside the Unicode range as written', () => {
        assert.equal(decodeHtmlEntities('a&#99999999999;b&#x110000;c&#39;'), 'a&#99999999999;b&#x110000;c\'');
    });

    it('should decode named and numeric entities and keep unknown ones', () => {
        assert.equal(decodeHtmlEntities('a&amp;b&#61;c&#x3d;d&quot;&bogus;'), 'a&b=c=d"&bogus;');
    });
});

describe('findMetaRefreshUrl', () => {
    it('should return the decoded url of the refresh the server renders', () => {
        const html = '<p>done</p><meta http-equiv="refresh" content="2; url=mmauthbeta://callback?MMAUTHTOKEN=a&amp;MMCSRF=b&amp;srv=https%3A%2F%2Fx">';
        assert.equal(findMetaRefreshUrl(html), 'mmauthbeta://callback?MMAUTHTOKEN=a&MMCSRF=b&srv=https%3A%2F%2Fx');
    });

    it('should return undefined when no meta refresh exists', () => {
        assert.equal(findMetaRefreshUrl('<meta charset="utf-8"><p>hi</p>'), undefined);
    });
});

describe('parseForm', () => {
    const html = `
        <form id="other" action="/other" method="post"><input name="x" value="1"></form>
        <form id="kc-form-login" onsubmit="login.disabled = true; return true;" action="https://kc.example.com/auth?session_code=a&amp;tab_id=b" method="post">
            <input id="username" name="username" type="text" />
            <input name="password" type="password"/>
            <input type="hidden" name="credentialId" value="" />
            <input type="submit" value="Sign In">
        </form>`;

    it('should read the form with the given id, its decoded action and every named input', () => {
        const form = parseForm(html, {id: 'kc-form-login'});
        assert.deepEqual(form, {
            action: 'https://kc.example.com/auth?session_code=a&tab_id=b',
            method: 'post',
            fields: {username: '', password: '', credentialId: ''},
        });
    });

    it('should read the first form when no id is given', () => {
        assert.deepEqual(parseForm(html), {action: '/other', method: 'post', fields: {x: '1'}});
    });

    it('should read the auto-post form of a SAML response', () => {
        const form = parseForm('<form method="POST" action="https://mm.example.com/login/sso/saml"><input type="hidden" name="SAMLResponse" value="PHNhbWw+=="/><input type="hidden" name="RelayState" value="r&amp;s"/></form>');
        assert.deepEqual(form?.fields, {SAMLResponse: 'PHNhbWw+==', RelayState: 'r&s'});
    });

    it('should skip unchecked checkboxes and radios and inputs without a name', () => {
        const form = parseForm('<form action="/a"><input type="checkbox" name="off" value="1"><input type="checkbox" name="on" value="2" checked><input type="radio" name="pick" value="a" checked="checked"><input type="radio" name="pick2" value="b" data-x="checked"><input value="nameless"><input name="text" value="t"></form>');
        assert.deepEqual(form?.fields, {on: '2', pick: 'a', text: 't'});
    });

    it('should return undefined when the form is missing', () => {
        assert.equal(parseForm(html, {id: 'nope'}), undefined);
    });
});
