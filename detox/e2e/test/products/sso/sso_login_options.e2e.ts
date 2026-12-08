// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {System, User} from '@support/server_api';
import {
    bringAppBack,
    connectForSso,
    goBack,
    patchSsoConfig,
    pickSsoConfigSections,
    ssoProviderPatch,
} from '@support/sso_test_helper';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {LoginScreen, SsoScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';

import type {SsoType} from '@support/ui/screen/login';

// SSO settings, the email sign-in options and the license are server-wide, so this runs on its own
// server and only in the SSO Detox configurations (detox/.detoxrc.json).
describe('SSO - Login options', () => {
    const {getSsoButton, getSsoButtonLabel} = LoginScreen;
    const allOff = {
        SamlSettings: {Enable: false},
        OpenIdSettings: {Enable: false},
        GitLabSettings: {Enable: false},
        GoogleSettings: {Enable: false},
        Office365Settings: {Enable: false},
    };
    let originalConfig: Record<string, unknown>;

    beforeAll(async () => {
        await User.apiAdminLogin(siteOneUrl);
        await System.apiRequireLicense(siteOneUrl);
        const {config} = await System.apiGetConfig(siteOneUrl);
        originalConfig = config;
    });

    beforeEach(async () => {
        // # Start every case from a server without SSO, using the system browser
        await patchSsoConfig(siteOneUrl, {
            ...allOff,
            EmailSettings: pickSsoConfigSections(originalConfig).EmailSettings,
            NativeAppSettings: {MobileExternalBrowser: true},
        });
    });

    afterAll(async () => {
        await User.apiAdminLogin(siteOneUrl);
        await patchSsoConfig(siteOneUrl, pickSsoConfigSections(originalConfig));
    });

    it('SSO-1 - should show the SAML button with its configured text', async () => {
        // # Enable SAML with a custom button text and connect
        await patchSsoConfig(siteOneUrl, ssoProviderPatch('SAML', {LoginButtonText: 'Company SSO'}));
        await connectForSso(serverOneUrl, getSsoButton('SAML'));

        // * Verify the button shows the custom text next to the email form
        await expect(getSsoButton('SAML')).toBeVisible();
        await expect(getSsoButtonLabel('SAML')).toHaveText('Company SSO');
        await expect(LoginScreen.usernameInput).toBeVisible();

        // # Clear the button text and connect again
        await patchSsoConfig(siteOneUrl, ssoProviderPatch('SAML', {LoginButtonText: ''}));
        await connectForSso(serverOneUrl, getSsoButton('SAML'));

        // * Verify the button shows the default text
        await expect(getSsoButtonLabel('SAML')).toHaveText('SAML');
    });

    it('SSO-2 - should show the OpenID button only while OpenID is enabled', async () => {
        // # Enable OpenID with a custom button text and connect
        await patchSsoConfig(siteOneUrl, ssoProviderPatch('OPENID', {ButtonText: 'Keycloak OpenID'}));
        await connectForSso(serverOneUrl, getSsoButton('OPENID'));

        // * Verify the button shows the custom text
        await expect(getSsoButton('OPENID')).toBeVisible();
        await expect(getSsoButtonLabel('OPENID')).toHaveText('Keycloak OpenID');

        // # Disable OpenID and connect again
        await patchSsoConfig(siteOneUrl, {OpenIdSettings: {Enable: false}});
        await connectForSso(serverOneUrl, LoginScreen.usernameInput);

        // * Verify the button is gone
        await expect(getSsoButton('OPENID')).not.toExist();
    });

    it('SSO-3 - should show a button for each enabled provider', async () => {
        // # Enable GitLab, Google and Office 365 and connect
        await patchSsoConfig(siteOneUrl, {
            ...ssoProviderPatch('GITLAB'),
            ...ssoProviderPatch('GOOGLE'),
            ...ssoProviderPatch('OFFICE365'),
        });
        await connectForSso(serverOneUrl, getSsoButton('GITLAB'));

        // * Verify each button shows the provider name, scrolling to it when needed
        const expectedLabels: Array<[SsoType, string]> = [['GITLAB', 'GitLab'], ['GOOGLE', 'Google'], ['OFFICE365', 'Entra ID']];
        for (const [type, label] of expectedLabels) {
            // eslint-disable-next-line no-await-in-loop -- one button at a time
            await waitFor(getSsoButton(type)).toBeVisible().whileElement(by.id(LoginScreen.testID.loginScreen)).scroll(100, 'down');
            // eslint-disable-next-line no-await-in-loop
            await expect(getSsoButtonLabel(type)).toHaveText(label);
        }
    });

    it('SSO-4 - should offer only SSO when email and username sign-in are off', async () => {
        // # Enable SAML, turn email and username sign-in off and connect
        await patchSsoConfig(siteOneUrl, {
            ...ssoProviderPatch('SAML'),
            EmailSettings: {EnableSignInWithEmail: false, EnableSignInWithUsername: false},
        });
        await connectForSso(serverOneUrl, getSsoButton('SAML'));

        // * Verify only the SSO option is offered
        await expect(LoginScreen.descriptionSelectOption).toBeVisible();
        await expect(LoginScreen.usernameInput).not.toExist();
        await expect(LoginScreen.passwordInput).not.toExist();
        await expect(LoginScreen.signinButton).not.toExist();
        await expect(getSsoButton('SAML')).toBeVisible();

        // # Restore email sign-in
        await patchSsoConfig(siteOneUrl, {EmailSettings: pickSsoConfigSections(originalConfig).EmailSettings});
    });

    it('SSO-5 - should open the SSO screen for each enabled provider', async () => {
        // # Enable every provider and connect
        await patchSsoConfig(siteOneUrl, {
            ...ssoProviderPatch('SAML'),
            ...ssoProviderPatch('OPENID'),
            ...ssoProviderPatch('GITLAB'),
            ...ssoProviderPatch('GOOGLE'),
            ...ssoProviderPatch('OFFICE365'),
        });
        const types: SsoType[] = ['SAML', 'OPENID', 'GITLAB', 'GOOGLE', 'OFFICE365'];
        /* eslint-disable no-await-in-loop -- one provider at a time, each ends on the login screen again */
        for (const type of types) {
            await connectForSso(serverOneUrl, getSsoButton('SAML'));

            // # Tap the provider's button
            await waitFor(getSsoButton(type)).toBeVisible().whileElement(by.id(LoginScreen.testID.loginScreen)).scroll(100, 'down');
            await getSsoButton(type).tap();

            // * Verify the SSO screen shows
            await SsoScreen.toBeVisible();

            // # Return from the browser
            await bringAppBack();

            // * Verify the app still waits for the login, without an error
            await waitFor(SsoScreen.redirectScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await expect(SsoScreen.errorTitle).not.toExist();
        }
        /* eslint-enable no-await-in-loop */
    });

    it('SSO-6 - should return to the login screen when the user cancels the SSO login', async () => {
        // # Enable SAML, connect, start the login and return from the browser
        await patchSsoConfig(siteOneUrl, ssoProviderPatch('SAML'));
        await connectForSso(serverOneUrl, getSsoButton('SAML'));
        await getSsoButton('SAML').tap();
        await bringAppBack();
        await SsoScreen.toBeVisible();

        // # Go back
        await goBack();

        // * Verify the login screen shows with the SAML button
        await LoginScreen.toBeVisible();
        await expect(getSsoButton('SAML')).toBeVisible();
    });
});
