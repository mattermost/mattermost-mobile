// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {pickSsoConfigSections, ssoProviderPatch, ssoRestoreFields} from './sso_config';
import {keycloakOpenIdPatch, keycloakSamlPatch} from './sso_keycloak';
import {ldapSettingsPatch} from './sso_ldap';

const keycloakFacts = {baseUrl: 'https://kc.example.com', realm: 'r', samlClientId: 'c', samlIdpCertificateFile: 'f.crt', oidcClientId: 'o', oidcClientSecret: 's'};

describe('pickSsoConfigSections', () => {
    it('should pick only the fields the specs change and never a secret or the Id that goes with it', () => {
        const config = {
            OpenIdSettings: {Enable: false, Id: 'id', Secret: '********', ButtonText: 'b', Scope: 'openid'},
            EmailSettings: {EnableSignInWithEmail: true, EnableSignInWithUsername: true, SMTPPassword: '********'},
            NativeAppSettings: {MobileExternalBrowser: false, AppDownloadLink: 'x'},
            GuestAccountsSettings: {Enable: true},
            ServiceSettings: {SiteURL: 'x'},
        };
        assert.deepEqual(pickSsoConfigSections(config), {
            OpenIdSettings: {Enable: false, ButtonText: 'b', Scope: 'openid'},
            EmailSettings: {EnableSignInWithEmail: true, EnableSignInWithUsername: true},
            NativeAppSettings: {MobileExternalBrowser: false},
            GuestAccountsSettings: {Enable: true},
        });
    });
});

// A secret cannot be read back, and an Id restored without its secret would be a mismatched pair
const NOT_RESTORED = new Set(['Secret', 'Id', 'BindPassword']);

describe('ssoRestoreFields', () => {
    it('should cover every field the spec patches set, except secrets and their Ids', () => {
        const patches: object[] = [
            ...(['SAML', 'OPENID', 'GITLAB', 'GOOGLE', 'OFFICE365'] as const).map((type) => ssoProviderPatch(type, {})),
            keycloakSamlPatch(keycloakFacts, 'https://mm.example.com', {GuestAttribute: 'username=u', EnableAdminAttribute: true, AdminAttribute: 'username=u'}),
            keycloakOpenIdPatch(keycloakFacts),
            ldapSettingsPatch({baseDn: 'ou=e2etest,dc=x', bindDn: 'cn=admin,dc=x', bindPassword: 'pw'}),
            {GuestAccountsSettings: {Enable: true}},
            {EmailSettings: {EnableSignInWithEmail: false, EnableSignInWithUsername: false}},
            {NativeAppSettings: {MobileExternalBrowser: true}},
        ];
        for (const patch of patches) {
            for (const [section, fields] of Object.entries(patch as Record<string, Record<string, unknown>>)) {
                for (const field of Object.keys(fields)) {
                    assert.ok(NOT_RESTORED.has(field) || ssoRestoreFields[section]?.includes(field), `${section}.${field} is not restored`);
                }
            }
        }
    });

    it('should not list any secret or Id', () => {
        const restored = Object.values(ssoRestoreFields).flat();
        for (const field of NOT_RESTORED) {
            assert.equal(restored.includes(field), false);
        }
    });
});
