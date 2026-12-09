// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {pickSsoConfigSections, ssoProviderPatch, ssoRestoreFields} from './sso_config';
import {keycloakOpenIdPatch, keycloakSamlPatch} from './sso_keycloak';

const keycloakFacts = {baseUrl: 'https://kc.example.com', realm: 'r', samlClientId: 'c', samlIdpCertificateFile: 'f.crt', oidcClientId: 'o', oidcClientSecret: 's'};

describe('pickSsoConfigSections', () => {
    it('should pick only the fields the specs change and never a secret', () => {
        const config = {
            OpenIdSettings: {Enable: false, Id: 'id', Secret: '********', ButtonText: 'b', Scope: 'openid'},
            EmailSettings: {EnableSignInWithEmail: true, EnableSignInWithUsername: true, SMTPPassword: '********'},
            NativeAppSettings: {MobileExternalBrowser: false, AppDownloadLink: 'x'},
            GuestAccountsSettings: {Enable: true},
            ServiceSettings: {SiteURL: 'x'},
        };
        assert.deepEqual(pickSsoConfigSections(config), {
            OpenIdSettings: {Enable: false, Id: 'id', ButtonText: 'b'},
            EmailSettings: {EnableSignInWithEmail: true, EnableSignInWithUsername: true},
            NativeAppSettings: {MobileExternalBrowser: false},
        });
    });
});

describe('ssoRestoreFields', () => {
    it('should cover every field the spec patches set, except secrets', () => {
        const patches: object[] = [
            ...(['SAML', 'OPENID', 'GITLAB', 'GOOGLE', 'OFFICE365'] as const).map((type) => ssoProviderPatch(type, {})),
            keycloakSamlPatch(keycloakFacts, 'https://mm.example.com'),
            keycloakOpenIdPatch(keycloakFacts),
            {EmailSettings: {EnableSignInWithEmail: false, EnableSignInWithUsername: false}},
            {NativeAppSettings: {MobileExternalBrowser: true}},
        ];
        for (const patch of patches) {
            for (const [section, fields] of Object.entries(patch as Record<string, Record<string, unknown>>)) {
                for (const field of Object.keys(fields)) {
                    assert.ok(field === 'Secret' || ssoRestoreFields[section]?.includes(field), `${section}.${field} is not restored`);
                }
            }
        }
    });

    it('should not list any secret', () => {
        assert.equal(Object.values(ssoRestoreFields).flat().includes('Secret'), false);
    });
});
