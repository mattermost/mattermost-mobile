// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {SsoType} from './ui/screen/login';

/**
 * The settings the SSO specs patch, which afterAll puts back. Only these fields are restored, and neither
 * secrets nor the client Ids that belong to them: GET /config returns secrets masked ("********"), so a
 * saved secret cannot be written back, and restoring an Id without its secret would leave a mismatched
 * pair. The provider credentials (Id and Secret) the specs overwrite are therefore left as the specs set
 * them, so these specs expect a disposable E2E stack server, not one whose OAuth credentials matter.
 */
export const ssoRestoreFields: Record<string, readonly string[]> = {
    SamlSettings: ['Enable', 'Verify', 'Encrypt', 'SignRequest', 'IdpURL', 'IdpDescriptorURL', 'IdpCertificateFile', 'ServiceProviderIdentifier', 'AssertionConsumerServiceURL', 'EmailAttribute', 'UsernameAttribute', 'LoginButtonText', 'GuestAttribute', 'EnableAdminAttribute', 'AdminAttribute'],
    OpenIdSettings: ['Enable', 'DiscoveryEndpoint', 'AuthEndpoint', 'TokenEndpoint', 'UserAPIEndpoint', 'ButtonText', 'Scope', 'UsePreferredUsername'],
    GitLabSettings: ['Enable', 'AuthEndpoint', 'TokenEndpoint', 'UserAPIEndpoint'],
    GoogleSettings: ['Enable', 'AuthEndpoint', 'TokenEndpoint', 'UserAPIEndpoint'],
    Office365Settings: ['Enable', 'DiscoveryEndpoint', 'AuthEndpoint', 'TokenEndpoint', 'UserAPIEndpoint'],
    EmailSettings: ['EnableSignInWithEmail', 'EnableSignInWithUsername'],
    NativeAppSettings: ['MobileExternalBrowser'],
    GuestAccountsSettings: ['Enable'],
    LdapSettings: ['Enable', 'LdapServer', 'LdapPort', 'BaseDN', 'BindUsername', 'UserFilter', 'GuestFilter', 'EnableAdminFilter', 'AdminFilter', 'IdAttribute', 'LoginIdAttribute', 'UsernameAttribute', 'EmailAttribute', 'FirstNameAttribute', 'LastNameAttribute'],
};

/**
 * Picks the fields the SSO specs change out of a saved server config, to patch back in afterAll.
 * @param config - the config read with apiGetConfig before the spec changed anything
 * @returns a patch that restores those fields; sections or fields the config lacks are left out
 */
export const pickSsoConfigSections = (config: Record<string, unknown>) => {
    const restore: Record<string, Record<string, unknown>> = {};
    for (const [section, fields] of Object.entries(ssoRestoreFields)) {
        const saved = config[section] as Record<string, unknown> | undefined;
        if (saved) {
            restore[section] = Object.fromEntries(fields.filter((field) => field in saved).map((field) => [field, saved[field]]));
        }
    }
    return restore;
};

// The server accepts these without an identity provider: SamlSettings.isValid only needs non-empty
// values (it does not read the certificate file) and demands more only when Verify or Encrypt is on,
// and the OAuth providers are only checked for a valid additional-scopes list.
const samlPlaceholder = {
    Enable: true,
    Verify: false,
    Encrypt: false,
    SignRequest: false,
    IdpURL: 'https://idp.example.com/sso',
    IdpDescriptorURL: 'https://idp.example.com/metadata',
    IdpCertificateFile: 'saml-idp.crt',
    ServiceProviderIdentifier: 'https://sp.example.com/saml',
    AssertionConsumerServiceURL: 'https://sp.example.com/login/sso/saml',
    EmailAttribute: 'Email',
    UsernameAttribute: 'Username',
    LoginButtonText: 'SAML',
};

const oauthPlaceholder = {
    Enable: true,
    Id: 'placeholder-id',
    Secret: 'placeholder-secret',
    AuthEndpoint: 'https://idp.example.com/oauth/authorize',
    TokenEndpoint: 'https://idp.example.com/oauth/token',
    UserAPIEndpoint: 'https://idp.example.com/api/user',
};

/**
 * Config patch that enables one SSO provider with placeholder values.
 * @param type - the provider to enable
 * @param overrides - settings to apply on top of the placeholders, e.g. a button text
 * @returns a patch per SSO type
 */
export const ssoProviderPatch = (type: SsoType, overrides: Record<string, unknown> = {}) => {
    switch (type) {
        case 'SAML':
            return {SamlSettings: {...samlPlaceholder, ...overrides}};
        case 'OPENID':
            return {OpenIdSettings: {...oauthPlaceholder, DiscoveryEndpoint: 'https://idp.example.com/.well-known/openid-configuration', ButtonText: 'Open ID', ...overrides}};
        case 'GITLAB':
            return {GitLabSettings: {...oauthPlaceholder, ...overrides}};
        case 'GOOGLE':
            return {GoogleSettings: {...oauthPlaceholder, ...overrides}};
        default:
            return {Office365Settings: {...oauthPlaceholder, DiscoveryEndpoint: '', ...overrides}};
    }
};

