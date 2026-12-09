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
    pickSsoConfigSections,
    bringAppBack,
    connectForSso,
    patchSsoConfig,
    ssoProviderPatch,
} from '@support/sso_test_helper';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelListScreen, LoginScreen, SsoScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';

// Enabling SAML and changing login settings is server-wide, so this runs on its own server and
// only in the SSO Detox configurations (detox/.detoxrc.json).
describe('SSO - Callback handling', () => {
    const {errorMessage, errorTitle, redirectScreen, successTitle, tryAgainButton} = SsoScreen;
    let originalConfig: Record<string, unknown>;

    beforeAll(async () => {
        await User.apiAdminLogin(siteOneUrl);
        await System.apiRequireLicense(siteOneUrl);
        const {config} = await System.apiGetConfig(siteOneUrl);
        originalConfig = config;

        // The login screen reads the SSO options when the app connects, so set them first.
        await patchSsoConfig(siteOneUrl, {
            ...ssoProviderPatch('SAML'),
            NativeAppSettings: {MobileExternalBrowser: true},
        });

        // # Prove the build registers the callback scheme before any case runs: deliverCallback fails
        // with a scheme error when the app does not react, so no case can mistake that for its own result
        await connectForSso(serverOneUrl, LoginScreen.getSsoButton('SAML'));
        await LoginScreen.getSsoButton('SAML').tap();
        await bringAppBack();
        await SsoScreen.toBeVisible();
        await SsoScreen.deliverCallback('srv=https://scheme-check.invalid');
    });

    beforeEach(async () => {
        // # Connect to server, start SAML login and return from the browser
        await connectForSso(serverOneUrl, LoginScreen.getSsoButton('SAML'));
        await LoginScreen.getSsoButton('SAML').tap();
        await bringAppBack();

        // * Verify the app waits for the browser login
        await SsoScreen.toBeVisible();
    });

    afterAll(async () => {
        await User.apiAdminLogin(siteOneUrl);
        await patchSsoConfig(siteOneUrl, pickSsoConfigSections(originalConfig));
    });

    it('SSO-7 - should reject a callback for a different server', async () => {
        // # Send a login result that names another server
        await SsoScreen.deliverCallback('MMAUTHTOKEN=abc&MMCSRF=def&srv=https://wrong.example.com');

        // * Verify the error is shown and the user is not logged in
        await expect(errorTitle).toBeVisible();
        await expect(errorMessage).toHaveText('Login failed: Unable to complete authentication with this server. Please try again.');
        await expect(successTitle).not.toBeVisible();
        await expect(ChannelListScreen.channelListScreen).not.toExist();
    });

    it('SSO-8 - should show the login failed error when the callback has no credentials', async () => {
        // # Send a callback with a server but no token or login code
        await SsoScreen.deliverCallback(`srv=${encodeURIComponent(serverOneUrl)}`);

        // * Verify the error and the retry action
        await expect(errorMessage).toHaveText('Your login attempt failed. Please try again.');
        await expect(tryAgainButton).toBeVisible();
    });

    it('SSO-9 - should show the error and allow a retry after an invalid token', async () => {
        // # Send a callback with an invalid token for this server
        await SsoScreen.deliverCallback(`MMAUTHTOKEN=invalidtoken&MMCSRF=invalidcsrf&srv=${encodeURIComponent(serverOneUrl)}`);

        // * Verify the success screen gives way to the error screen
        await waitFor(errorTitle).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Try again and return from the browser
        await tryAgainButton.tap();
        await bringAppBack();

        // * Verify the app waits for the browser login again, without the error
        await waitFor(redirectScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(errorTitle).not.toBeVisible();
    });
});
