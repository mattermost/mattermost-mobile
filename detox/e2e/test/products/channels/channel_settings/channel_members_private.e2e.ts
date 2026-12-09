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
    ServerScreen,
} from '@support/ui/screen';
import {isIos, timeouts, wait, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

describe('Channels', () => {
    const serverOneDisplayName = 'Server 1';

    // Base setup (shared across all tests)
    let testUser: any;
    let testTeam: any;

    // Test-specific data
    let privateChannel1: any; // For MM-T3204
    let privUser: any; // For MM-T3204

    beforeAll(async () => {
        // 1. Base setup (shared across all tests)
        const {user, team} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testTeam = team;

        // 2. MM-T3204: Private channel + user to add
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

        // 3. Login once with test user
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
});
