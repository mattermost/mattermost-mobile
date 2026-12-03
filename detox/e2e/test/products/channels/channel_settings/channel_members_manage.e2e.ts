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
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ManageChannelMembersScreen,
    ServerScreen,
} from '@support/ui/screen';
import {isIos, timeouts, wait, waitForElementToExist} from '@support/utils';

describe('Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';

    // Base setup (shared across all tests)
    let testUser: any;
    let testTeam: any;
    let testChannel: any;

    // Test-specific data
    let memberUser: any; // For MM-T3196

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

        // 2. MM-T3196: User already in channel for removal
        const {user: newUser3, error: newUser3Error} = await User.apiCreateUser(siteOneUrl, {prefix: 'member'});
        if (!newUser3?.id) {
            throw new Error(`[beforeAll] Failed to create memberUser: ${JSON.stringify(newUser3Error ?? 'no user returned')}`);
        }
        await Team.apiAddUserToTeam(siteOneUrl, newUser3.id, testTeam.id);
        await Channel.apiAddUserToChannel(siteOneUrl, newUser3.id, testChannel.id);
        memberUser = newUser3;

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

    it('MM-T3196_1 - RN apps Manage members in channel', async () => {
        // # Use pre-created user (already in channel)
        const removedUser = memberUser;

        // # Open default test channel
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // # Open channel info and tap members option
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        await tapMembersOption();
        await ManageChannelMembersScreen.closeTutorial();
        await ManageChannelMembersScreen.toBeVisible();

        await wait(timeouts.TWO_SEC);
        await ManageChannelMembersScreen.toggleManageMode();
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
