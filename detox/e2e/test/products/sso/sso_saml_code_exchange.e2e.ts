// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {randomBytes} from 'node:crypto';

import {User} from '@support/server_api';
import {s256Challenge} from '@support/sso_callback';
import {getSamlMobileCallback} from '@support/sso_keycloak';
import {
    enableKeycloakSaml,
    patchSsoFeatureFlags,
    restoreSsoConfig,
    runAllCleanupSteps,
    readSsoConfig,
    saveSsoConfig,
    startSsoLogin,
    throwIfError,
    trackKeycloakUsers,
} from '@support/sso_test_helper';
import {hasKeycloakAdmin, siteOneUrl, ssoCallbackScheme} from '@support/test_config';
import {ChannelListScreen, SsoScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// SAML settings and the feature flag of the one-time login code are server-wide, so this runs on its
// own server and only in the SSO Detox configurations (detox/.detoxrc.json). It makes its own Keycloak
// user with the realm's admin API and is skipped (describe.skip) unless the KEYCLOAK_* variables, with
// the admin account, are set. The server must accept the MobileSSOCodeExchange flag: it takes writes of
// the flag only where it has a feature flag service, so elsewhere it needs
// MM_FEATUREFLAGS_MOBILESSOCODEEXCHANGE=true in its environment, and beforeAll says so when it is not on.
const describeWithKeycloak = hasKeycloakAdmin ? describe : describe.skip;

describeWithKeycloak('SSO - SAML one-time login code', () => {
    let keycloakUsers: ReturnType<typeof trackKeycloakUsers>;
    let originalConfig: Record<string, unknown>;
    let originalCodeExchange: boolean;

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();
        originalCodeExchange = (originalConfig.FeatureFlags as Record<string, boolean> | undefined)?.MobileSSOCodeExchange === true;

        // The login screen reads the SSO options when the app connects, so set them first.
        await enableKeycloakSaml();
        await patchSsoFeatureFlags(siteOneUrl, {MobileSSOCodeExchange: true});
        const config = await readSsoConfig(siteOneUrl);
        if ((config.FeatureFlags as Record<string, boolean> | undefined)?.MobileSSOCodeExchange !== true) {
            throw new Error('the server ignored the MobileSSOCodeExchange flag; set MM_FEATUREFLAGS_MOBILESSOCODEEXCHANGE=true in its environment');
        }
    });

    beforeEach(() => {
        // Each test tracks, and removes, the Keycloak users it creates
        keycloakUsers = trackKeycloakUsers();
    });

    afterEach(async () => {
        await keycloakUsers.removeAll();
    });

    afterAll(async () => {
        // Every step runs, so a failed deletion cannot leave the server config changed
        await runAllCleanupSteps([
            {
                name: 'restore the code exchange feature flag',
                run: async () => {
                    throwIfError(await User.apiAdminLogin(siteOneUrl), 'admin login');
                    await patchSsoFeatureFlags(siteOneUrl, {MobileSSOCodeExchange: originalCodeExchange});
                },
            },
            {name: 'restore the SSO config', run: () => restoreSsoConfig(originalConfig)},
        ]);
    });

    it('should reject a one-time login code made for another PKCE challenge', async () => {
        // # Start a SAML login in the app, so it waits for the callback with a challenge of its own
        const {user} = await keycloakUsers.create('samlpkce');
        await startSsoLogin('SAML');

        // # Do the browser's part with a challenge the app does not know the verifier of
        const verifier = randomBytes(32).toString('base64url');
        const callbackUrl = await getSamlMobileCallback(siteOneUrl, user, ssoCallbackScheme, undefined, {codeChallenge: s256Challenge(verifier), state: 'teststate'});

        // * Verify the server answered with a one-time code and no session token
        jestExpect(callbackUrl).toContain('login_code=');
        jestExpect(callbackUrl).not.toContain('MMAUTHTOKEN');

        // # Open the callback in the app
        await device.openURL({url: callbackUrl});

        // * Verify the exchange is refused: the app shows the error and does not log in
        await waitFor(SsoScreen.errorTitle).toBeVisible().withTimeout(timeouts.ONE_MIN);
        await expect(ChannelListScreen.channelListScreen).not.toExist();

        // * Verify the server created no mobile session for the user
        const {user: created} = await User.apiGetUserByUsername(siteOneUrl, user.username);
        const {sessions} = await User.apiGetUserSessions(siteOneUrl, created.id);
        jestExpect(sessions.filter((session: any) => session.props.isMobile === 'true')).toHaveLength(0);
    });
});
