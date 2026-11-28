// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Channel, Setup, Team, User} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    AddMembersScreen,
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ManageChannelMembersScreen,
    ServerScreen,
} from '@support/ui/screen';
import {isIos, timeouts, wait, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

describe('Channels', () => {
    const serverOneDisplayName = 'Server 1';

    // Base setup (shared across all tests)
    let testUser: any;
    let testTeam: any;
    let testChannel: any;

    // Test-specific data
    let privateChannel1: any; // For MM-T3204
    let privUser: any; // For MM-T3204
    let privateChannel2: any; // For MM-T3205
    let removeMeUser: any; // For MM-T3205

    const tapMembersOption = async () => {
        try {
            await ChannelInfoScreen.scrollView.scroll(200, 'down');
        } catch {
            // scrollView may not need scrolling
        }
        await waitFor(ChannelInfoScreen.membersOption).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelInfoScreen.membersOption.tap();
    };

    beforeAll(async () => {
        // 1. Base setup (shared across all tests)
        const {user, team, channel} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testTeam = team;
        testChannel = channel;

        // 2. Test 1 (MM-T3195): User for adding to channel
        const {user: newUser1, error: newUser1Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'addmember'});
        if (!newUser1?.id) {
            throw new Error(`[beforeAll] Failed to create addMemberUser: ${JSON.stringify(newUser1Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser1.id, testTeam.id);

        // 3. Test 2 (MM-T856): Another user for adding to channel
        const {user: newUser2, error: newUser2Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'user2'});
        if (!newUser2?.id) {
            throw new Error(`[beforeAll] Failed to create user2: ${JSON.stringify(newUser2Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser2.id, testTeam.id);

        // 4. Test 3 (MM-T3196): User already in channel for removal
        const {user: newUser3, error: newUser3Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'member'});
        if (!newUser3?.id) {
            throw new Error(`[beforeAll] Failed to create memberUser: ${JSON.stringify(newUser3Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser3.id, testTeam.id);
        await Channel.apiAddUserToChannel(siteOneUrl, newUser3.id, testChannel.id);

        // 5. Test 4 (MM-T3204): Private channel + user to add
        const {channel: privChan1} = await Channel.apiCreateChannel(siteOneUrl, {
            teamId: testTeam.id,
            type: 'P',
        });
        if (!privChan1?.id) {
            throw new Error('[beforeAll] Failed to create private channel 1');
        }
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, privChan1.id);
        privateChannel1 = privChan1;

        const {user: newUser4, error: newUser4Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'privuser'});
        if (!newUser4?.id) {
            throw new Error(`[beforeAll] Failed to create privUser: ${JSON.stringify(newUser4Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser4.id, testTeam.id);
        privUser = newUser4;

        // 6. Test 5 (MM-T3205): Private channel + user already in it for removal
        const {channel: privChan2} = await Channel.apiCreateChannel(siteOneUrl, {
            teamId: testTeam.id,
            type: 'P',
        });
        if (!privChan2?.id) {
            throw new Error('[beforeAll] Failed to create private channel 2');
        }
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, privChan2.id);
        privateChannel2 = privChan2;

        const {user: newUser5, error: newUser5Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'removeme'});
        if (!newUser5?.id) {
            throw new Error(`[beforeAll] Failed to create removeMeUser: ${JSON.stringify(newUser5Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser5.id, testTeam.id);
        await Channel.apiAddUserToChannel(siteOneUrl, newUser5.id, privChan2.id);
        removeMeUser = newUser5;

        // 7. Test 6 (MM-T878): Two users for GM creation
        const {user: gmUserOne, error: gmUserOneError} = await User.apiCreateUser(siteOneUrl, {prefix: 'gmuser1'});
        if (!gmUserOne?.id) {
            throw new Error(`[beforeAll] Failed to create gmUser1: ${JSON.stringify(gmUserOneError ?? 'no user returned')}`);
        }
        await wait(timeouts.ONE_SEC);
        const {user: gmUserTwo, error: gmUserTwoError} = await User.apiCreateUser(siteOneUrl, {prefix: 'gmuser2'});
        if (!gmUserTwo?.id) {
            throw new Error(`[beforeAll] Failed to create gmUser2: ${JSON.stringify(gmUserTwoError ?? 'no user returned')}`);
        }
        await wait(timeouts.ONE_SEC);
        await Team.apiAddUserToTeam(siteOneUrl, gmUserOne.id, testTeam.id);
        await wait(timeouts.ONE_SEC);
        await Team.apiAddUserToTeam(siteOneUrl, gmUserTwo.id, testTeam.id);
        await wait(timeouts.ONE_SEC);

        // 8. Login once with test user
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // Reset to channel list between tests. Prior tests can leave modals (Add Members,
        // Channel Info) or a pushed channel screen open, which makes sidebar/header taps fail.
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T3204 - RN apps Add user to private channel', async () => {
        // # Use pre-created private channel and user
        const privateChannel = privateChannel1;
        const newUser = privUser;

        // # Open private channel (Find Channels is reliable for API-created channels)
        await ChannelScreen.openViaFindChannels(privateChannel.name);

        // # Open channel info and tap add members
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        await expect(ChannelInfoScreen.addMembersAction).toBeVisible();
        await ChannelInfoScreen.addMembersAction.tap();
        await wait(timeouts.TWO_SEC);

        // # Dismiss tutorial if present and search and add user
        await AddMembersScreen.dismissTutorial();
        await AddMembersScreen.toBeVisible();
        await AddMembersScreen.searchAndAddUser(newUser.username, newUser.id);

        // expo-router pops AddMembersScreen one level back to Channel Info — close it first.
        await ChannelInfoScreen.close();

        // * Verify user added system message appears
        await ChannelScreen.toBeVisible();
        await wait(timeouts.TWO_SEC);
        const addedToChannel = isIos() ? /.*added to the channel.*/i : new RegExp(`.*@${newUser.username}.*added to the channel.*`, 'i');
        await waitForElementToExist(element(by.text(addedToChannel).withAncestor(by.id(ChannelScreen.postList.testID.flatList))), timeouts.HALF_MIN);

        await ChannelScreen.back();
    });

    it('MM-T3205 - RN apps Remove user from private channel', async () => {
        // # Use pre-created private channel and user (already in channel)
        const privateChannel = privateChannel2;
        const removedUser = removeMeUser;

        // # Open private channel (Find Channels is reliable for API-created channels)
        await ChannelScreen.openViaFindChannels(privateChannel.name);

        // # Open channel info and tap members option
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        await tapMembersOption();
        await wait(timeouts.TWO_SEC);

        await ManageChannelMembersScreen.manageButton.tap({x: 1, y: 1});
        await wait(timeouts.TWO_SEC);

        // # Search and remove user
        await ManageChannelMembersScreen.searchAndRemoveUser(removedUser.username, removedUser.id);

        // * Verify user removed system message appears
        // On iOS, device.pressBack() in searchAndRemoveUser is a no-op — close ManageMembers manually
        if (isIos()) {
            await ManageChannelMembersScreen.close();
        }
        await ChannelInfoScreen.close();
        await ChannelScreen.toBeVisible();
        await wait(timeouts.TWO_SEC);
        await waitForElementToExist(element(by.text(/.*removed from the channel.*/i).withAncestor(by.id(ChannelScreen.postList.testID.flatList))), timeouts.HALF_MIN);

        await ChannelScreen.back();
    });
});
