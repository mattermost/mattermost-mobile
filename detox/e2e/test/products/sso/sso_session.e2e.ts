// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Team, User} from '@support/server_api';
import {
    deliverKeycloakCallback,
    enableKeycloakSaml,
    logoutFromApp,
    restoreSsoConfig,
    runAllCleanupSteps,
    saveSsoConfig,
    signInWithKeycloak,
    startSsoLogin,
    throwIfError,
    trackKeycloakUsers,
    waitForSsoLanding,
} from '@support/sso_test_helper';
import {hasKeycloakAdmin, siteOneUrl} from '@support/test_config';
import {ChannelListScreen, ServerScreen} from '@support/ui/screen';
import {timeouts, waitForFirstPresent} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// SAML settings and the sessions of the users they create are server-wide, so this runs on its own
// server and only in the SSO Detox configurations (detox/.detoxrc.json). It makes its own Keycloak
// users with the realm's admin API and is skipped (describe.skip) unless the KEYCLOAK_* variables,
// with the admin account, are set.
const describeWithKeycloak = hasKeycloakAdmin ? describe : describe.skip;

describeWithKeycloak('SSO - SAML session', () => {
    let keycloakUsers: ReturnType<typeof trackKeycloakUsers>;
    let originalConfig: Record<string, unknown>;
    let team: any;

    const getUserId = async (username: string): Promise<string> => {
        const {user} = await User.apiGetUserByUsername(siteOneUrl, username);

        return user.id;
    };

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();
        ({team} = await Team.apiCreateTeam(siteOneUrl, {type: 'O'}));

        // The login screen reads the SSO options when the app connects, so set them first.
        await enableKeycloakSaml();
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
            {name: 'restore the SSO config', run: () => restoreSsoConfig(originalConfig)},
            {name: 'delete the team', run: async () => throwIfError(await Team.apiDeleteTeam(siteOneUrl, team.id), 'delete the team')},
        ]);
    });

    it('should reuse the account when the same user signs in with SAML again', async () => {
        // # Sign in with SAML as a new user, join the team and log out
        const {user} = await keycloakUsers.create('samlagain');
        await signInWithKeycloak('SAML', user, team.id);
        const userId = await getUserId(user.username);
        await logoutFromApp();

        // # Sign in with the same Keycloak user again
        const {landed} = await signInWithKeycloak('SAML', user);

        // * Verify the login goes straight to the channel list of the team, on the same account
        jestExpect(landed).toBe('channelList');
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();
        jestExpect(await getUserId(user.username)).toBe(userId);

        // # Log out
        await logoutFromApp();
    });

    it('should mark the session as mobile and SAML and end it on logout', async () => {
        // # Sign in with SAML as a new user and add it to the team
        const {user} = await keycloakUsers.create('samlsession');
        await signInWithKeycloak('SAML', user, team.id);
        const userId = await getUserId(user.username);

        // * Verify the user has exactly one session, marked as a mobile SAML session
        const {sessions} = await User.apiGetUserSessions(siteOneUrl, userId);
        jestExpect(sessions).toHaveLength(1);
        jestExpect(sessions[0].props.isMobile).toBe('true');
        jestExpect(sessions[0].props.isSaml).toBe('true');

        // # Log out in the app
        await logoutFromApp();

        // * Verify the server ended the session
        const {sessions: remaining} = await User.apiGetUserSessions(siteOneUrl, userId);
        jestExpect(remaining).toHaveLength(0);
    });

    it('should return to the server screen when an admin revokes the session, and allow a new login', async () => {
        // # Sign in with SAML as a new user and add it to the team
        const {user} = await keycloakUsers.create('samlrevoke');
        await signInWithKeycloak('SAML', user, team.id);
        const userId = await getUserId(user.username);
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();

        // # Revoke every session of the user, as an admin does in the System Console
        const {error} = await User.apiRevokeAllUserSessions(siteOneUrl, userId);
        jestExpect(error).toBeUndefined();

        // # Make the app send a request when it has not noticed the revoked session yet
        let landed = await waitForFirstPresent([['server', ServerScreen.serverScreen]], timeouts.TEN_SEC);
        if (!landed) {
            // Tap the channel without waiting for it to open: the request it sends ends the session, and the
            // app can show the server screen before the channel does
            await ChannelListScreen.getChannelItemDisplayName('channels', 'town-square').tap();
            landed = await waitForFirstPresent([['server', ServerScreen.serverScreen]], timeouts.ONE_MIN);
        }

        // * Verify the app ended the session and shows the server screen: a 401 on a request logs the user out
        // (forceLogoutIfNecessary), and the logout of the active server relaunches the app on the server
        // screen (SessionManager.onLogout), not on the login screen
        jestExpect(landed).toBe('server');

        // # Sign in with the same Keycloak user again
        await startSsoLogin('SAML');
        await deliverKeycloakCallback('SAML', user);

        // * Verify the login works and the user has exactly one session, the new one
        jestExpect(await waitForSsoLanding()).toBe('channelList');
        await waitFor(ChannelListScreen.headerTeamButton).toBeVisible().withTimeout(timeouts.ONE_MIN);
        const {sessions} = await User.apiGetUserSessions(siteOneUrl, userId);
        jestExpect(sessions).toHaveLength(1);

        // # Log out
        await logoutFromApp();
    });
});
