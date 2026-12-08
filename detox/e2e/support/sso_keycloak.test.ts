// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {getSamlMobileCallback, keycloakOpenIdPatch, keycloakSamlPatch, type FetchLike, type KeycloakFacts} from './sso_keycloak';

const facts: KeycloakFacts = {
    baseUrl: 'https://kc.example.com/',
    realm: 'test',
    samlClientId: 'mm-saml',
    samlIdpCertificateFile: 'idp.crt',
    oidcClientId: 'mm-oidc',
    oidcClientSecret: 'secret',
};

describe('keycloak settings patches', () => {
    it('should build the SAML settings from the realm url and the site url', () => {
        const {SamlSettings} = keycloakSamlPatch(facts, 'https://mm.example.com/');
        assert.equal(SamlSettings.IdpURL, 'https://kc.example.com/realms/test/protocol/saml');
        assert.equal(SamlSettings.ServiceProviderIdentifier, 'mm-saml');
        assert.equal(SamlSettings.AssertionConsumerServiceURL, 'https://mm.example.com/login/sso/saml');
        assert.equal(SamlSettings.IdpCertificateFile, 'idp.crt');
    });

    it('should build the OpenID settings from the realm url', () => {
        const {OpenIdSettings} = keycloakOpenIdPatch(facts);
        assert.equal(OpenIdSettings.DiscoveryEndpoint, 'https://kc.example.com/realms/test/.well-known/openid-configuration');
        assert.equal(OpenIdSettings.Id, 'mm-oidc');
        assert.equal(OpenIdSettings.Enable, true);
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

    it('should fail without echoing page content when a step is not a form', async () => {
        const fetchImpl: FetchLike = async () => reply(200, {}, '<p>secret page</p>');
        await assert.rejects(
            getSamlMobileCallback('https://mm.example.com', {username: 'u', password: 'p'}, 'mmauthbeta://', fetchImpl),
            (error: Error) => error.message.includes('neither a form') && !error.message.includes('secret page'),
        );
    });
});
