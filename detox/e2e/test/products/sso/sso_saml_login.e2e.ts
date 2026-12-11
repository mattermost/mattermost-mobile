// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Team, User} from '@support/server_api';
import {getSamlMobileCallback, keycloakSamlPatch} from '@support/sso_keycloak';
import {
    getSsoUserId,
    joinTeamAfterSsoLogin,
    patchSsoConfig,
    pickSsoConfigSections,
    runAllCleanupSteps,
    logoutFromApp,
    saveSsoConfig,
    startSsoLogin,
    throwIfError,
    waitForSsoLanding,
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
import {expect} from 'detox';

// SAML settings and the login options are server-wide, so this runs on its own server and only in the
// SSO Detox configurations (detox/.detoxrc.json). It needs the Keycloak service of the E2E stack and is skipped (describe.skip) unless the KEYCLOAK_* variables are set.
const describeWithKeycloak = hasKeycloak ? describe : describe.skip;

describeWithKeycloak('SSO - SAML login', () => {
    let originalConfig: Record<string, unknown>;
    let team: any;

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();

        // The Keycloak user is new to the server and has no team, so the spec adds it to this one
        ({team} = await Team.apiCreateTeam(siteOneUrl, {type: 'O'}));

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
                throwIfError(await User.apiAdminLogin(siteOneUrl), 'admin login');
                await patchSsoConfig(siteOneUrl, pickSsoConfigSections(originalConfig));
            },
        }, {
            name: 'delete the team',
            run: async () => throwIfError(await Team.apiDeleteTeam(siteOneUrl, team.id), 'delete the team'),
        }]);
    });

    it('should log in with SAML through the identity provider', async () => {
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

        // # Give the user the team when the login lands on a user without one
        const landed = await waitForSsoLanding();
        await joinTeamAfterSsoLogin({landed, userId: await getSsoUserId(keycloakUsername), teamId: team.id});

        // * Verify the user is logged in and lands on the channel list of the team
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();

        // # Log out
        await logoutFromApp();
    });
});
