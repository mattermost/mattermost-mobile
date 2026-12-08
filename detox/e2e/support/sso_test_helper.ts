// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {System} from '@support/server_api';
import {LoginScreen, ServerScreen, SsoScreen} from '@support/ui/screen';
import {isAndroid, tapNativeBackButton, timeouts, waitForFirstPresent} from '@support/utils';

import type {SsoType} from '@support/ui/screen/login';

/**
 * Settings sections the SSO specs change; afterAll restores each from the config read in beforeAll.
 */
export const ssoConfigSections = [
    'SamlSettings',
    'OpenIdSettings',
    'GitLabSettings',
    'GoogleSettings',
    'Office365Settings',
    'EmailSettings',
    'NativeAppSettings',
    'GuestAccountsSettings',
] as const;

/**
 * Picks the sections the SSO specs change out of a saved server config, to patch back in afterAll.
 * @param config - the config read with apiGetConfig before the spec changed anything
 * @returns a patch that restores those sections
 */
export const pickSsoConfigSections = (config: Record<string, unknown>) => {
    return Object.fromEntries(ssoConfigSections.filter((name) => name in config).map((name) => [name, config[name]]));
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

/**
 * Brings the app back to the foreground, as returning from the system browser does.
 */
export const bringAppBack = async () => {
    await device.launchApp({newInstance: false});
};

/**
 * Goes back one screen with the platform's back action.
 */
export const goBack = async () => {
    if (isAndroid()) {
        await device.pressBack();
    } else {
        await tapNativeBackButton();
    }
};

/**
 * Leaves the SSO screens and the login screen until the server screen shows, so the app connects again
 * and reads the server's current login options.
 */
export const goToServerScreen = async () => {
    /* eslint-disable no-await-in-loop -- one screen at a time */
    for (let step = 0; step < 4; step++) {
        const landed = await waitForFirstPresent([

            // Topmost first: a screen can stay mounted under the one pushed over it.
            ['ssoError', SsoScreen.errorTitle],
            ['ssoSuccess', SsoScreen.successTitle],
            ['sso', SsoScreen.redirectScreen],
            ['login', LoginScreen.loginScreen],
            ['server', ServerScreen.serverScreen],
        ], timeouts.TEN_SEC);
        if (landed === 'server') {
            return;
        }
        if (!landed) {
            throw new Error('goToServerScreen: no known screen is showing');
        }
        await goBack();
    }
    /* eslint-enable no-await-in-loop */
    throw new Error('goToServerScreen: still not on the server screen after going back four times');
};

/**
 * Connects to a server from the server screen. The email form can be hidden by the config, so the caller
 * names what proves the login screen has loaded.
 * @param serverUrl - the server to connect to
 * @param loginReadyElement - an element of the login screen that the current config shows
 */
export const connectForSso = async (serverUrl: string, loginReadyElement: Detox.NativeElement) => {
    await goToServerScreen();
    await ServerScreen.connectToServer(serverUrl, 'Server 1', loginReadyElement);
};

/**
 * Patches the server config and fails the spec when the server refuses it, so a rejected placeholder
 * shows up as a setup error and not as a missing button.
 * @param baseUrl - the server to change
 * @param patch - the partial config to apply
 */
export const patchSsoConfig = async (baseUrl: string, patch: Record<string, unknown>) => {
    const {error} = await System.apiPatchConfig(baseUrl, patch);
    if (error) {
        throw new Error(`patchSsoConfig: the server refused the config patch: ${error.message ?? error.id ?? 'unknown error'}`);
    }
};
