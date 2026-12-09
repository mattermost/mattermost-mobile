// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup, Team, User} from '@support/server_api';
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
    const channelsCategory = 'channels';

    // Base setup (shared across all tests)
    let testUser: any;
    let testTeam: any;
    let testChannel: any;

    // Test-specific data
    let addMemberUser: any; // For MM-T3195

    beforeAll(async () => {
        // 1. Base setup (shared across all tests)
        const {user, team, channel} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testTeam = team;
        testChannel = channel;

        // 2. MM-T3195: user to add to the channel
        const {user: newUser1, error: newUser1Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'addmember'});
        if (!newUser1?.id) {
            throw new Error(`[beforeAll] Failed to create addMemberUser: ${JSON.stringify(newUser1Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser1.id, testTeam.id);
        addMemberUser = newUser1;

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

    it('MM-T3195 - RN apps Add members to channel', async () => {
        // # Use pre-created user
        const newUser = addMemberUser;

        // # Open default test channel
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // # Open channel info and tap add members
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        await expect(ChannelInfoScreen.addMembersAction).toBeVisible();
        await ChannelInfoScreen.addMembersAction.tap();
        await wait(timeouts.TWO_SEC);

        // # Dismiss tutorial if present
        await AddMembersScreen.dismissTutorial();
        await AddMembersScreen.toBeVisible();

        // # Search and add user
        await AddMembersScreen.searchAndAddUser(newUser.username, newUser.id);
        await ChannelInfoScreen.close();

        // * Verify user added system message appears
        await ChannelScreen.toBeVisible();
        await wait(timeouts.TWO_SEC);
        const addedToChannel = isIos() ? /.*added to the channel.*/i : new RegExp(`.*@${newUser.username}.*added to the channel.*`, 'i');
        await waitForElementToExist(element(by.text(addedToChannel).withAncestor(by.id(ChannelScreen.postList.testID.flatList))), timeouts.HALF_MIN);
        await ChannelScreen.back();

    });
});
