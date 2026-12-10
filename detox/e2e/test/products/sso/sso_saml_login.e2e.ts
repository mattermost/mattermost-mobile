// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {System, User} from '@support/server_api';
import {getSamlMobileCallback, keycloakSamlPatch} from '@support/sso_keycloak';
import {
    patchSsoConfig,
    pickSsoConfigSections,
    runAllCleanupSteps,
    startSsoLogin,
} from '@support/sso_test_helper';
import {
    hasKeycloak,
    keycloakOidcClientId,
    keycloakOidcClientSecret,
    keycloakPassword,
    keycloakRealm,
    keycloakSamlClientId,
    keycloakSamlIdpCertificateFile,
    keycloakUrl,
    keycloakUsername,
    siteOneUrl,
    ssoCallbackScheme,
} from '@support/test_config';
import {ChannelListScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {waitFor} from 'detox';

// SAML settings and the login options are server-wide, so this runs on its own server and only in the
// SSO Detox configurations (detox/.detoxrc.json). It needs the Keycloak service of the E2E stack and is skipped (describe.skip) unless the KEYCLOAK_* variables are set.
const describeWithKeycloak = hasKeycloak ? describe : describe.skip;

describeWithKeycloak('SSO - SAML login', () => {
    let originalConfig: Record<string, unknown>;

    beforeAll(async () => {
        await User.apiAdminLogin(siteOneUrl);
        await System.apiRequireLicense(siteOneUrl);
        const {config} = await System.apiGetConfig(siteOneUrl);
        originalConfig = config;

        // The login screen reads the SSO options when the app connects, so set them first.
        await patchSsoConfig(siteOneUrl, {
            ...keycloakSamlPatch({
                baseUrl: keycloakUrl,
                realm: keycloakRealm,
                samlClientId: keycloakSamlClientId,
                samlIdpCertificateFile: keycloakSamlIdpCertificateFile,
                oidcClientId: keycloakOidcClientId,
                oidcClientSecret: keycloakOidcClientSecret,
            }, siteOneUrl),
            NativeAppSettings: {MobileExternalBrowser: true},
        });
    });

    afterAll(async () => {
        await runAllCleanupSteps([{
            name: 'restore the SSO config',
            run: async () => {
                await User.apiAdminLogin(siteOneUrl);
                await patchSsoConfig(siteOneUrl, pickSsoConfigSections(originalConfig));
            },
        }]);
    });

    it('SSO-11 - should log in with SAML through the identity provider', async () => {
        // # Connect to server, start SAML login and return from the system browser, which opens in front
        // of the app (no view can be asserted while it is there) and which Detox cannot drive
        await startSsoLogin('SAML');

        // # Do the browser's part: sign in at the identity provider, then open the app callback it returns
        const callbackUrl = await getSamlMobileCallback(
            siteOneUrl,
            {username: keycloakUsername, password: keycloakPassword},
            ssoCallbackScheme,
        );
        await device.openURL({url: callbackUrl});

        // * Verify the user is logged in and lands on the channel list
        await waitFor(ChannelListScreen.channelListScreen).toBeVisible().withTimeout(timeouts.ONE_MIN);
    });
});
