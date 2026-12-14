// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {getOpenIdMobileCallback, getSamlMobileCallback, keycloakOpenIdPatch, keycloakSamlPatch, type FetchLike, type KeycloakFacts} from './sso_keycloak';

const facts: KeycloakFacts = {
    baseUrl: 'https://kc.example.com/',
    realm: 'test',
    samlClientId: 'mm-saml',
    samlIdpCertificateFile: 'idp.crt',
    oidcClientId: 'mm-oidc',
    oidcClientSecret: 'secret',
};

describe('keycloak settings patches', () => {
    it('should build the SAML settings from the facts and the site url, leaving the IdP urls to the server', () => {
        const {SamlSettings} = keycloakSamlPatch(facts, 'https://mm.example.com/');
        assert.equal('IdpURL' in SamlSettings, false);
        assert.equal('IdpDescriptorURL' in SamlSettings, false);
        assert.equal(SamlSettings.EmailAttribute, 'urn:oid:1.2.840.113549.1.9.1');
        assert.equal(SamlSettings.UsernameAttribute, 'username');
        assert.equal(SamlSettings.ServiceProviderIdentifier, 'mm-saml');
        assert.equal(SamlSettings.AssertionConsumerServiceURL, 'https://mm.example.com/login/sso/saml');
        assert.equal(SamlSettings.IdpCertificateFile, 'idp.crt');
    });

    it('should apply SAML overrides on top of the Keycloak settings', () => {
        const {SamlSettings} = keycloakSamlPatch(facts, 'https://mm.example.com', {GuestAttribute: 'username=guest1'});
        assert.equal(SamlSettings.GuestAttribute, 'username=guest1');
        assert.equal(SamlSettings.ServiceProviderIdentifier, 'mm-saml');
    });

    it('should build the OpenID settings from the realm url', () => {
        const {OpenIdSettings} = keycloakOpenIdPatch(facts);
        assert.equal(OpenIdSettings.DiscoveryEndpoint, 'https://kc.example.com/realms/test/.well-known/openid-configuration');
        assert.equal(OpenIdSettings.Id, 'mm-oidc');
        assert.equal(OpenIdSettings.Enable, true);
        assert.equal(OpenIdSettings.Scope, 'openid profile email');
        assert.equal(OpenIdSettings.UsePreferredUsername, true);
    });
});

describe('getSamlMobileCallback', () => {
    const reply = (status: number, headers: Record<string, string | string[]>, body = '') => ({
        status,
        headers: {
            get: (name: string) => {
                const value = headers[name.toLowerCase()];
                return typeof value === 'string' ? value : null;
            },
            getSetCookie: () => {
                const value = headers['set-cookie'];
                return Array.isArray(value) ? value : [];
            },
        } as unknown as Headers,
        text: async () => body,
    });

    it('should log in through the form, post the SAML response back and return the callback', async () => {
        const calls: Array<{url: string; method: string; cookie?: string; body?: string}> = [];
        const fetchImpl: FetchLike = async (url, init) => {
            calls.push({url, method: init.method, cookie: init.headers.Cookie, body: init.body});
            if (url.startsWith('https://mm.example.com/login/sso/saml?')) {
                return reply(302, {location: 'https://kc.example.com/login?x=1', 'set-cookie': ['mmsess=1; Path=/']});
            }
            if (url === 'https://kc.example.com/login?x=1') {
                return reply(200, {'set-cookie': ['KC=2; Path=/; HttpOnly']}, '<form id="kc-form-login" action="https://kc.example.com/post?a=1&amp;b=2" method="post"><input name="username"><input name="password"><input type="hidden" name="h" value="v"></form>');
            }
            if (url === 'https://kc.example.com/post?a=1&b=2') {
                return reply(200, {}, '<form method="post" action="https://mm.example.com/login/sso/saml"><input type="hidden" name="SAMLResponse" value="r"><input type="hidden" name="RelayState" value="s"></form>');
            }
            return reply(200, {}, '<meta http-equiv="refresh" content="2; url=mmauthbeta://callback?MMAUTHTOKEN=t&amp;srv=x">');
        };

        const callback = await getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl);

        assert.equal(callback, 'mmauthbeta://callback?MMAUTHTOKEN=t&srv=x');
        assert.equal(calls.length, 4);
        assert.equal(calls[1]?.cookie, undefined);
        assert.equal(calls[2]?.cookie, 'KC=2');
        assert.equal(calls[2]?.body, 'username=u&password=p&h=v');
        assert.equal(calls[3]?.body, 'SAMLResponse=r&RelayState=s');
        assert.equal(calls[3]?.cookie, 'mmsess=1');
    });

    it('should send the code challenge and the invite token the app would add to the start url', async () => {
        const urls: string[] = [];
        const fetchImpl: FetchLike = async (url) => {
            urls.push(url);
            return reply(200, {}, '<meta http-equiv="refresh" content="0; url=mmauthbeta://callback?login_code=c">');
        };

        const callback = await getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl, {codeChallenge: 'chal', state: 'st', inviteToken: 'tok'});

        assert.equal(callback, 'mmauthbeta://callback?login_code=c');
        const query = new URL(urls[0] ?? '').searchParams;
        assert.deepEqual(Object.fromEntries(query), {
            action: 'mobile',
            redirect_to: 'mmauthbeta://callback',
            state: 'st',
            code_challenge: 'chal',
            code_challenge_method: 'S256',
            t: 'tok',
        });
    });

    it('should fail without echoing page content when a step is not a form', async () => {
        const fetchImpl: FetchLike = async () => reply(200, {}, '<p>secret page</p>');
        await assert.rejects(
            getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl),
            (error: Error) => error.message.includes('neither the login form') && !error.message.includes('secret page'),
        );
    });

    it('should not submit a form that is neither the login form nor a post-back', async () => {
        const calls: string[] = [];
        const fetchImpl: FetchLike = async (url) => {
            calls.push(url);
            return reply(200, {}, '<form method="post" action="https://kc.example.com/update"><input type="password" name="password-new" value="secret-field"></form>');
        };
        await assert.rejects(
            getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl),
            (error: Error) => error.message.includes('neither the login form') && error.message.includes('host mm.example.com') && !error.message.includes('secret-field'),
        );
        assert.equal(calls.length, 1);
    });

    it('should submit a post-back form that carries an authorization code', async () => {
        const fetchImpl: FetchLike = async (_url, init) => {
            if (init.method === 'POST') {
                return reply(200, {}, '<meta http-equiv="refresh" content="0; url=mmauthbeta://callback?login_code=c">');
            }
            return reply(200, {}, '<form method="post" action="https://mm.example.com/cb"><input type="hidden" name="code" value="x"></form>');
        };
        const callback = await getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl);
        assert.equal(callback, 'mmauthbeta://callback?login_code=c');
    });

    it('should repeat a POST after a 307 and turn it into a GET after a 302', async () => {
        const calls: Array<{url: string; method: string; body?: string}> = [];
        const form = '<form id="kc-form-login" action="https://kc.example.com/post" method="post"><input name="username"><input name="password"></form>';
        const fetchImpl: FetchLike = async (url, init) => {
            calls.push({url, method: init.method, body: init.body});
            if (url === 'https://mm.example.com/login/sso/saml?action=mobile&redirect_to=mmauthbeta%3A%2F%2Fcallback') {
                return reply(200, {}, form);
            }
            if (url === 'https://kc.example.com/post') {
                return reply(307, {location: 'https://kc.example.com/post2'});
            }
            if (url === 'https://kc.example.com/post2') {
                return reply(302, {location: 'https://kc.example.com/next'});
            }
            return reply(200, {}, '<meta http-equiv="refresh" content="0; url=mmauthbeta://callback?login_code=c">');
        };

        await getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl);

        assert.deepEqual(calls.slice(1).map(({url, method, body}) => [url, method, body]), [
            ['https://kc.example.com/post', 'POST', 'username=u&password=p'],
            ['https://kc.example.com/post2', 'POST', 'username=u&password=p'],
            ['https://kc.example.com/next', 'GET', undefined],
        ]);
    });

    it('should drop a cookie the server expires', async () => {
        const cookies: Array<string | undefined> = [];
        const fetchImpl: FetchLike = async (url, init) => {
            cookies.push(init.headers.Cookie);
            if (url.includes('mobile_login')) {
                return reply(302, {location: 'https://mm.example.com/b', 'set-cookie': ['keep=1; Path=/', 'gone=1; Path=/']});
            }
            if (url.endsWith('/b')) {
                return reply(302, {location: 'https://mm.example.com/c', 'set-cookie': ['gone=; Max-Age=0; Path=/', 'old=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT']});
            }
            return reply(200, {}, '<meta http-equiv="refresh" content="0; url=mmauthbeta://callback?login_code=c">');
        };

        await getOpenIdMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl);

        assert.deepEqual(cookies.slice(1), ['keep=1; gone=1', 'keep=1']);
    });

    it('should fail clearly when the Node version cannot list every Set-Cookie header', async () => {
        const fetchImpl: FetchLike = async () => ({status: 200, headers: {get: () => null} as unknown as Headers, text: async () => ''});
        await assert.rejects(
            getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl),
            /getSetCookie is missing/,
        );
    });

    it('should stop at the first login form shown again after posting credentials', async () => {
        let posts = 0;
        const form = '<form id="kc-form-login" action="https://kc.example.com/post" method="post"><input name="username"><input name="password"></form>';
        const fetchImpl: FetchLike = async (url, init) => {
            if (init.method === 'POST') {
                posts++;
            }
            return url.startsWith('https://mm.example.com/') ? reply(302, {location: 'https://kc.example.com/login'}) : reply(200, {}, form);
        };
        await assert.rejects(
            getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'hunter2'}, 'mmauthbeta://', fetchImpl),
            (error: Error) => error.message === 'followLogin: Keycloak rejected the login for the test user',
        );
        assert.equal(posts, 1);
    });
});
