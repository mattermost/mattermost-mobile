// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @multi_server

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup, Team, User} from '@support/server_api';
import {
    enableKeycloakSaml,
    restoreSsoConfig,
    runAllCleanupSteps,
    saveSsoConfig,
    signInWithKeycloak,
    throwIfError,
    trackKeycloakUsers,
} from '@support/sso_test_helper';
import {hasKeycloakAdmin, hasSecondServer, serverTwoUrl, siteOneUrl, siteTwoUrl} from '@support/test_config';
import {ChannelListScreen, HomeScreen, LoginScreen, ServerListScreen, ServerScreen} from '@support/ui/screen';
import {timeouts, wait, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

// SAML settings are server-wide, so this changes only the first server and leaves the second one on
// email sign-in. It runs on its own servers and only in the SSO Detox configurations
// (detox/.detoxrc.json). It needs two distinct servers and the Keycloak service with its admin
// account, and is skipped (describe.skip) without them.
const describeWithKeycloakAndTwoServers = hasKeycloakAdmin && hasSecondServer ? describe : describe.skip;

describeWithKeycloakAndTwoServers('SSO - Email on one server and SAML on another', () => {
    const serverOneDisplayName = 'Server 1';
    const serverTwoDisplayName = 'Server 2';
    let keycloakUsers: ReturnType<typeof trackKeycloakUsers>;
    let originalConfig: Record<string, unknown>;
    let team: any;

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();
        ({team} = await Team.apiCreateTeam(siteOneUrl, {type: 'O'}));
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
        // Every step runs, so a failed logout or deletion cannot leave the server config changed
        await runAllCleanupSteps([
            {name: 'log out of the first server', run: () => HomeScreen.logout()},
            {name: 'log out of the second server', run: () => HomeScreen.logout()},
            {name: 'restore the SSO config', run: () => restoreSsoConfig(originalConfig)},
            {name: 'delete the team', run: async () => throwIfError(await Team.apiDeleteTeam(siteOneUrl, team.id), 'delete the team')},
        ]);
    });

    it('should keep an email login on one server while another server uses SAML', async () => {
        // # Log in by email on the second server
        await User.apiAdminLogin(siteTwoUrl);
        const {user: emailUser} = await Setup.apiInit(siteTwoUrl);
        await ServerScreen.connectToServer(serverTwoUrl, serverTwoDisplayName);
        await LoginScreen.login(emailUser);

        // * Verify the channel list of the second server
        await ChannelListScreen.toBeVisible();
        await expect(ChannelListScreen.headerServerDisplayName).toHaveText(serverTwoDisplayName);

        // # Add the first server and sign in there with SAML; the new user has no team, so the spec adds it to this one
        await ServerListScreen.open();
        await ServerListScreen.closeTutorial();
        await ServerListScreen.tapAddServerButton();
        await waitForElementToExist(ServerScreen.headerTitleAddServer, timeouts.TEN_SEC);
        const {user} = await keycloakUsers.create('samlmulti');
        await signInWithKeycloak('SAML', user, team.id);

        // * Verify the channel list of the first server, with the team the user was added to loaded
        await ChannelListScreen.toBeVisible();
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();
        await expect(ChannelListScreen.headerServerDisplayName).toHaveText(serverOneDisplayName);

        // # Switch to the second server
        await ServerListScreen.open();
        await ServerListScreen.switchToServer(serverTwoDisplayName);

        // * Verify the email user is still logged in there
        await ChannelListScreen.toBeVisible();
        await expect(ChannelListScreen.headerServerDisplayName).toHaveText(serverTwoDisplayName);

        // # Switch back to the first server
        await wait(timeouts.ONE_SEC);
        await ServerListScreen.open();
        await ServerListScreen.switchToServer(serverOneDisplayName);

        // * Verify the first server opens without asking to log in again
        await ChannelListScreen.toBeVisible();
        await expect(ChannelListScreen.headerServerDisplayName).toHaveText(serverOneDisplayName);
    });
});
