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
import {ChannelListScreen, ChannelScreen, SelectTeamScreen, UserProfileScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// SAML settings, the guest settings and the new accounts they create are server-wide, so this runs on
// its own server and only in the SSO Detox configurations (detox/.detoxrc.json). It makes its own
// Keycloak users with the realm's admin API and is skipped (describe.skip) unless the KEYCLOAK_*
// variables, with the admin account, are set.
const describeWithKeycloak = hasKeycloakAdmin ? describe : describe.skip;

// The invite email is read from the stack's Inbucket over HTTP, which only INBUCKET_URL (with INBUCKET_USERNAME
// and INBUCKET_PASSWORD) says is reachable; SSO-16 is skipped without it.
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

    it('SSO-13 - should provision a user who matches the SAML guest attribute as a guest', async () => {
        // # Make the username of a new Keycloak user the guest attribute, and sign in with SAML
        const {user} = await keycloakUsers.create('samlguest');
        await patchGuests(`username=${user.username}`);
        await signInWithKeycloak('SAML', user);

        // * Verify the account is a guest and, with no team yet, the app asks for a team
        jestExpect(await getRoles(user.username)).toContain('system_guest');
        await SelectTeamScreen.toBeVisible();

        // # Add the guest to the team and to one channel
        const {user: guest} = await User.apiGetUserByUsername(siteOneUrl, user.username);
        await Team.apiAddUserToTeam(siteOneUrl, guest.id, team.id);
        await Channel.apiAddUserToChannel(siteOneUrl, guest.id, channel.id);

        // * Verify the app moves on to the channel list with the invited channel
        await waitFor(ChannelListScreen.channelListScreen).toBeVisible().withTimeout(timeouts.ONE_MIN);
        await waitFor(ChannelListScreen.getChannelItemDisplayName(channelsCategory, channel.name)).toExist().withTimeout(timeouts.TEN_SEC);

        // # Post a message and open the profile of its author
        await ChannelScreen.open(channelsCategory, channel.name);
        const message = `guest post ${Date.now()}`;
        const {post} = await ChannelScreen.postMessageAndVerify(message, channel.id, siteOneUrl);
        await ChannelScreen.getPostListPostItem(post.id, message).postListPostItemHeaderDisplayName.tap();
        await UserProfileScreen.toBeVisible();

        // * Verify the profile carries the guest tag
        await expect(UserProfileScreen.guestTag).toBeVisible();

        // # Log out
        await UserProfileScreen.close();
        await logoutFromApp();
    });

    it('SSO-14 - should provision a user as a member when the SAML guest attribute does not match', async () => {
        // # Set a guest attribute no user matches, and sign in with SAML
        const {user} = await keycloakUsers.create('samlmember');
        await patchGuests('username=no-such-user');
        await signInWithKeycloak('SAML', user);

        // * Verify the account is a member, and the open team is offered, which a guest would not see
        const roles = await getRoles(user.username);
        jestExpect(roles).toContain('system_user');
        jestExpect(roles).not.toContain('system_guest');
        await SelectTeamScreen.toBeVisible();
        await expect(SelectTeamScreen.getTeamDisplayName(team.id)).toBeVisible();

        // # Log out
        await logoutFromApp();
    });

    it('SSO-15 - should provision a user who matches the SAML admin attribute as a system admin', async () => {
        // # Make the username of a new Keycloak user the admin attribute, and sign in with SAML
        const {user} = await keycloakUsers.create('samladmin');
        await enableKeycloakSaml({GuestAttribute: '', EnableAdminAttribute: true, AdminAttribute: `username=${user.username}`}, {GuestAccountsSettings: {Enable: true}});
        await signInWithKeycloak('SAML', user);

        // * Verify the account is a system admin and the open team is offered
        jestExpect(await getRoles(user.username)).toContain('system_admin');
        await SelectTeamScreen.toBeVisible();
        await expect(SelectTeamScreen.getTeamDisplayName(team.id)).toBeVisible();

        // # Join the team
        await SelectTeamScreen.joinTeam(team.id);

        // * Verify the admin reaches the channel list of the team
        await expect(ChannelListScreen.channelListScreen).toBeVisible();

        // # Log out
        await logoutFromApp();
    });

    itWithMail('SSO-16 - should add a user invited as a guest to the invited team and channel on first SAML login', async () => {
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
