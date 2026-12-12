// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup, User} from '@support/server_api';
import {
    connectForSso,
    deliverKeycloakCallback,
    enableKeycloakOpenId,
    logoutFromApp,
    restoreSsoConfig,
    runAllCleanupSteps,
    saveSsoConfig,
    signInWithKeycloak,
    startSsoLogin,
    trackKeycloakUsers,
    waitForSsoLanding,
} from '@support/sso_test_helper';
import {hasKeycloakOpenId, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelListScreen, LoginScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// OpenID settings and the sign-in method of accounts are server-wide, so this runs on its own server
// and only in the SSO Detox configurations (detox/.detoxrc.json). The switch itself is done through
// the admin API (PUT /users/{id}/auth), as the web app's Sign-in Method screen is not part of the
// mobile app. It makes its own Keycloak users with the realm's admin API and is skipped
// (describe.skip) unless the KEYCLOAK_* variables, with the admin account and the OpenID client, are set.
const describeWithKeycloakOpenId = hasKeycloakOpenId ? describe : describe.skip;

describeWithKeycloakOpenId('SSO - Account switch between email and OpenID', () => {
    let keycloakUsers: ReturnType<typeof trackKeycloakUsers>;
    const switchedPassword = 'Sw1tched-Passw0rd';
    let originalConfig: Record<string, unknown>;

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();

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
        ]);
    });

    it('should refuse the password of an account switched to OpenID and sign in to the same account with OpenID', async () => {
        // # Create an email account in a team, and a Keycloak user with the same username and email
        const {user: emailUser} = await Setup.apiInit(siteOneUrl);
        const {user: keycloakUser, id: keycloakId} = await keycloakUsers.create('oidcswitch', {username: emailUser.username, email: emailUser.email});

        // # Switch the account to OpenID, whose id is the Keycloak id of the user (the "sub" claim)
        const {error} = await User.apiUpdateUserAuth(siteOneUrl, emailUser.id, {auth_service: 'openid', auth_data: keycloakId});
        jestExpect(error).toBeUndefined();

        // # Sign in with the old email and password
        await connectForSso(serverOneUrl, LoginScreen.usernameInput);
        await LoginScreen.usernameInput.replaceText(emailUser.email);
        await LoginScreen.passwordInput.replaceText(emailUser.password);
        await LoginScreen.signinButton.tap();

        // * Verify the login fails with the server's generic invalid-credentials message, which does not reveal the
        // account's sign-in method, and stays on the login screen
        await waitFor(LoginScreen.passwordInputError).toHaveText('Enter a valid email or username and/or password, or sign in using another method.').withTimeout(timeouts.TEN_SEC);
        await expect(LoginScreen.loginScreen).toBeVisible();

        // # Sign in with OpenID as the Keycloak user
        await startSsoLogin('OPENID');
        await deliverKeycloakCallback('OPENID', keycloakUser);

        // * Verify the login goes to the channel list of the team the account was in, so no new account was created
        jestExpect(await waitForSsoLanding()).toBe('channelList');
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();
        const {user: switched} = await User.apiGetUserById(siteOneUrl, emailUser.id);
        jestExpect([switched.auth_service, switched.auth_data]).toEqual(['openid', keycloakId]);

        // # Log out
        await logoutFromApp();
    });

    it('should accept a new password after an OpenID account is switched to email', async () => {
        // # Sign in with OpenID as a new Keycloak user, add it to a team and log out
        const {team} = await Setup.apiInit(siteOneUrl);
        const {user} = await keycloakUsers.create('oidctoemail');
        await signInWithKeycloak('OPENID', user, team.id);
        const {user: created} = await User.apiGetUserByUsername(siteOneUrl, user.username);
        await logoutFromApp();

        // # Switch the account to email and set its password, as the switch clears it
        const {error: switchError} = await User.apiUpdateUserAuth(siteOneUrl, created.id, {auth_service: 'email'});
        jestExpect(switchError).toBeUndefined();
        const {error: passwordError} = await User.apiUpdateUserPassword(siteOneUrl, created.id, switchedPassword);
        jestExpect(passwordError).toBeUndefined();

        // # Sign in with the email and the new password
        await LoginScreen.login({newUser: {email: user.email, password: switchedPassword}});

        // * Verify the login reaches the channel list on an account that signs in by email
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();
        const {user: switched} = await User.apiGetUserByUsername(siteOneUrl, user.username);
        jestExpect(switched.auth_service).toBe('');

        // # Log out
        await logoutFromApp();
    });
});
