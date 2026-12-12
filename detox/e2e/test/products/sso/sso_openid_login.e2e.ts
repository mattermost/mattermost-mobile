// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Team, User} from '@support/server_api';
import {parseSsoCallbackQuery} from '@support/sso_callback';
import {updateKeycloakUser} from '@support/sso_keycloak_admin';
import {
    deliverKeycloakCallback,
    enableKeycloakOpenId,
    getKeycloakAdmin,
    getSsoUserId,
    joinTeamAfterSsoLogin,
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
import {hasKeycloakOpenId, siteOneUrl} from '@support/test_config';
import {AccountScreen, ChannelListScreen, LoginScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// OpenID settings and the accounts they create are server-wide, so this runs on its own server and
// only in the SSO Detox configurations (detox/.detoxrc.json). It makes its own Keycloak users with
// the realm's admin API and is skipped (describe.skip) unless the KEYCLOAK_* variables, with the admin
// account and the OpenID client, are set.
const describeWithKeycloakOpenId = hasKeycloakOpenId ? describe : describe.skip;

describeWithKeycloakOpenId('SSO - OpenID login', () => {
    let keycloakUsers: ReturnType<typeof trackKeycloakUsers>;
    let originalConfig: Record<string, unknown>;
    let team: any;

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();
        ({team} = await Team.apiCreateTeam(siteOneUrl, {type: 'O'}));

        // The login screen reads the SSO options when the app connects, so set them first.
        await enableKeycloakOpenId();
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

    it('should create the account on the first OpenID login', async () => {
        // # Sign in with OpenID as a new Keycloak user
        const {user} = await keycloakUsers.create('oidcuser');
        await startSsoLogin('OPENID');
        await deliverKeycloakCallback('OPENID', user);

        const landed = await waitForSsoLanding();

        // * Verify the server created the account through OpenID with the Keycloak email
        const {user: created} = await User.apiGetUserByUsername(siteOneUrl, user.username);
        jestExpect(created.auth_service).toBe('openid');
        jestExpect(created.email).toBe(user.email);

        // # Give the new account the team, as it has none
        await joinTeamAfterSsoLogin({landed, userId: created.id, teamId: team.id});

        // * Verify the channel list of the team shows
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();

        // # Log out
        await logoutFromApp();
    });

    it('should end the session on logout', async () => {
        // # Sign in with OpenID as a new Keycloak user, keeping the session token of the callback
        const {user} = await keycloakUsers.create('oidclogout');
        await startSsoLogin('OPENID');
        const callbackUrl = await deliverKeycloakCallback('OPENID', user);
        const token = parseSsoCallbackQuery(callbackUrl).MMAUTHTOKEN ?? '';
        jestExpect(token).not.toBe('');
        const landed = await waitForSsoLanding();
        await joinTeamAfterSsoLogin({landed, userId: await getSsoUserId(user.username), teamId: team.id});

        // * Verify the session token works
        jestExpect((await User.apiGetMeStatusWithToken(siteOneUrl, token)).status).toBe(200);

        // # Log out in the app
        await logoutFromApp();

        // * Verify the login options show again and the token no longer works
        await LoginScreen.reachLoginForm();
        await expect(LoginScreen.getSsoButton('OPENID')).toBeVisible();
        jestExpect((await User.apiGetMeStatusWithToken(siteOneUrl, token)).status).toBe(401);
    });

    it('should bring a name change in Keycloak to the app at the next login', async () => {
        // # Sign in with OpenID as a new Keycloak user, join the team and log out
        const {user, id} = await keycloakUsers.create('oidcsync');
        await signInWithKeycloak('OPENID', user, team.id);
        await logoutFromApp();

        // # Change the first and last name of the user in Keycloak, and sign in again
        await updateKeycloakUser(getKeycloakAdmin(), id, {firstName: 'Renamed', lastName: 'Person'});
        await signInWithKeycloak('OPENID', user);

        // * Verify the server took over the new name
        const {user: renamed} = await User.apiGetUserByUsername(siteOneUrl, user.username);
        jestExpect([renamed.first_name, renamed.last_name]).toEqual(['Renamed', 'Person']);

        // # Open the account tab
        await AccountScreen.open();

        // * Verify the account shows the new name
        const {userInfoUserDisplayName} = AccountScreen.getUserInfo(renamed.id);
        await waitFor(userInfoUserDisplayName).toHaveText('Renamed Person').withTimeout(timeouts.TEN_SEC);

        // # Log out
        await AccountScreen.logout();
    });
});
