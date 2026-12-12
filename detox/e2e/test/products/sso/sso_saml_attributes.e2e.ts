// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Channel, Team, User} from '@support/server_api';
import {inbucketConfigFrom, waitForMailboxBody, type InbucketConfig} from '@support/sso_inbucket';
import {findInviteToken} from '@support/sso_invite';
import {
    deliverKeycloakCallback,
    describeElements,
    enableKeycloakSaml,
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
import {hasKeycloakAdmin, siteOneUrl} from '@support/test_config';
import {ChannelListScreen, ChannelScreen, UserProfileScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// SAML settings, the guest settings and the new accounts they create are server-wide, so this runs on
// its own server and only in the SSO Detox configurations (detox/.detoxrc.json). It makes its own
// Keycloak users with the realm's admin API and is skipped (describe.skip) unless the KEYCLOAK_*
// variables, with the admin account, are set.
const describeWithKeycloak = hasKeycloakAdmin ? describe : describe.skip;

// The invite email is read from the stack's Inbucket over HTTP, which only INBUCKET_URL (with INBUCKET_USERNAME
// and INBUCKET_PASSWORD) says is reachable; the invite-email test is skipped without it.
const inbucket = inbucketConfigFrom(process.env);
const itWithMail = inbucket ? it : it.skip;

describeWithKeycloak('SSO - SAML guest and admin attributes', () => {
    const keycloakUsers = trackKeycloakUsers();
    const channelsCategory = 'channels';
    let originalConfig: Record<string, unknown>;
    let team: any;
    let channel: any;

    const getRoles = async (username: string): Promise<string[]> => {
        const {user} = await User.apiGetUserByUsername(siteOneUrl, username);

        return user.roles.split(' ');
    };

    // Guest accounts must be on for the guest attribute to apply; the attribute applies to the next login.
    const patchGuests = async (guestAttribute: string) => {
        await User.apiAdminLogin(siteOneUrl);
        await enableKeycloakSaml({GuestAttribute: guestAttribute, EnableAdminAttribute: false, AdminAttribute: ''}, {GuestAccountsSettings: {Enable: true}});
    };

    beforeAll(async () => {
        originalConfig = await saveSsoConfig();
        ({team} = await Team.apiCreateTeam(siteOneUrl, {type: 'O'}));
        ({channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: team.id, type: 'O'}));
    });

    afterAll(async () => {
        // Every step runs, so a failed deletion cannot leave the server config changed
        await runAllCleanupSteps([
            {name: 'delete the Keycloak users', run: keycloakUsers.removeAll},
            {name: 'restore the SSO config', run: () => restoreSsoConfig(originalConfig)},
            {name: 'delete the team', run: async () => throwIfError(await Team.apiDeleteTeam(siteOneUrl, team.id), 'delete the team')},
        ]);
    });

    it('should provision a user who matches the SAML guest attribute as a guest', async () => {
        // # Make the username of a new Keycloak user the guest attribute, and sign in with SAML
        const {user} = await keycloakUsers.create('samlguest');
        await patchGuests(`username=${user.username}`);
        const {landed} = await signInWithKeycloak('SAML', user);

        // * Verify the account is a guest
        jestExpect(await getRoles(user.username)).toContain('system_guest');

        // # Add the guest to the team and to one channel
        await joinTeamAfterSsoLogin({landed, userId: await getSsoUserId(user.username), teamId: team.id, channelId: channel.id});

        // * Verify the channel list shows the invited channel
        await waitFor(ChannelListScreen.getChannelItemDisplayName(channelsCategory, channel.name)).toExist().withTimeout(timeouts.TEN_SEC);

        // # Post a message and open the profile of its author
        await ChannelScreen.open(channelsCategory, channel.name);
        const message = `guest post ${Date.now()}`;
        const {post} = await ChannelScreen.postMessageAndVerify(message, channel.id, siteOneUrl);
        await ChannelScreen.getPostListPostItem(post.id, message).postListPostItemHeaderDisplayName.tap();
        await UserProfileScreen.toBeVisible();

        // * Verify the profile carries the guest tag
        try {
            await waitFor(UserProfileScreen.guestTag).toBeVisible().withTimeout(timeouts.TEN_SEC);
        } catch (error) {
            // The profile shows the guest tag on screen yet the id is not matched: say what the app exposes
            const found = await describeElements({
                guestTag: UserProfileScreen.guestTag,
                displayName: UserProfileScreen.userDisplayName,
                username: UserProfileScreen.username,
                guestText: element(by.text('GUEST')),
                guestTextMixedCase: element(by.text('Guest')),
            });
            throw new Error(`${String(error)} Elements: ${found}`);
        }

        // # Log out
        await UserProfileScreen.close();
        await logoutFromApp();
    });

    it('should provision a user as a member when the SAML guest attribute does not match', async () => {
        // # Set a guest attribute no user matches, and sign in with SAML
        const {user} = await keycloakUsers.create('samlmember');
        await patchGuests('username=no-such-user');
        const {landed} = await signInWithKeycloak('SAML', user);

        // * Verify the account is a member and not a guest
        const roles = await getRoles(user.username);
        jestExpect(roles).toContain('system_user');
        jestExpect(roles).not.toContain('system_guest');

        // # Join the open team, which a guest could not, and wait for its channel list
        await joinTeamAfterSsoLogin({landed, userId: await getSsoUserId(user.username), teamId: team.id});

        // # Log out
        await logoutFromApp();
    });

    it('should provision a user who matches the SAML admin attribute as a system admin', async () => {
        // # Make the username of a new Keycloak user the admin attribute, and sign in with SAML
        const {user} = await keycloakUsers.create('samladmin');
        await enableKeycloakSaml({GuestAttribute: '', EnableAdminAttribute: true, AdminAttribute: `username=${user.username}`}, {GuestAccountsSettings: {Enable: true}});
        const {landed} = await signInWithKeycloak('SAML', user);

        // * Verify the account is a system admin
        jestExpect(await getRoles(user.username)).toContain('system_admin');

        // # Join the team
        await joinTeamAfterSsoLogin({landed, userId: await getSsoUserId(user.username), teamId: team.id});

        // * Verify the admin reaches the channel list of the team
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();

        // # Log out
        await logoutFromApp();
    });

    itWithMail('should add a user invited as a guest to the invited team and channel on first SAML login', async () => {
        // # Make the new user a guest by SAML attribute and invite their email to the team and one channel
        const {user} = await keycloakUsers.create('samlinvited');
        await patchGuests(`username=${user.username}`);
        const {error} = await Team.apiInviteGuestsToTeam(siteOneUrl, team.id, {emails: [user.email], channels: [channel.id]});
        jestExpect(error).toBeUndefined();

        // # Take the invite token from the email and sign in with SAML as the app does for a link
        const inviteToken = findInviteToken(await waitForMailboxBody(inbucket as InbucketConfig, user.email.split('@')[0] ?? ''));
        jestExpect(inviteToken).toBeDefined();
        await startSsoLogin('SAML');
        await deliverKeycloakCallback('SAML', user, {inviteToken});

        // * Verify the login lands on the channel list without asking for a team, with the invited channel
        jestExpect(await waitForSsoLanding()).toBe('channelList');
        await expect(ChannelListScreen.getChannelItemDisplayName(channelsCategory, channel.name)).toExist();

        // # Log out
        await logoutFromApp();
    });
});
