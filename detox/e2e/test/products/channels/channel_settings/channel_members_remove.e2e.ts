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

    // Base setup (shared across all tests)
    let testUser: any;
    let testTeam: any;

    // Test-specific data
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
        const {user, team} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testTeam = team;

        // 2. MM-T3205: Private channel + user already in it for removal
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
        await ManageChannelMembersScreen.closeTutorial();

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
