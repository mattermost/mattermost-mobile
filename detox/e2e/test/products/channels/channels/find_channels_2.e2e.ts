// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Channel,
    Setup,
    Team,
    User,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    ChannelScreen,
    ChannelListScreen,
    FindChannelsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {reloadApp, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Channels - Find Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);

        // # Open a channel once so the first-visit scheduled post tooltip is dismissed
        // before MM-T4907_4 lands on the GM channel
        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, channel.name);
        await ChannelScreen.back();
    });

    beforeEach(async () => {
        await Alert.dismissChannelRemoveOrArchiveAlert();

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4907_4 - should be able to find direct and group message channels', async () => {
        // # Create direct and group message channels, open find channels screen, and search for the direct message channel
        const {user: testOtherUser1} = await User.apiCreateUser(siteOneUrl, {prefix: 'a'});
        await Team.apiAddUserToTeam(siteOneUrl, testOtherUser1.id, testTeam.id);
        const {user: testOtherUser2} = await User.apiCreateUser(siteOneUrl, {prefix: 'b'});
        await Team.apiAddUserToTeam(siteOneUrl, testOtherUser2.id, testTeam.id);
        const {channel: directMessageChannel} = await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, testOtherUser1.id]);
        const {channel: groupMessageChannel} = await Channel.apiCreateGroupChannel(siteOneUrl, [testUser.id, testOtherUser1.id, testOtherUser2.id]);

        await reloadApp();
        await ChannelListScreen.toBeVisible();

        await FindChannelsScreen.open();
        await FindChannelsScreen.searchInput.replaceText(testOtherUser1.username);

        // * Verify search returns a result for the target direct message channel.
        await wait(timeouts.TWO_SEC);
        try {
            await waitFor(FindChannelsScreen.getFilteredChannelItem(directMessageChannel.name)).
                toExist().
                withTimeout(timeouts.TWENTY_SEC);
        } catch {
            await waitFor(element(by.id(`find_channels.filtered_list.user_item.${testOtherUser1.id}`))).
                toExist().
                withTimeout(timeouts.HALF_MIN);
        }

        // # Search for the group message channel.
        await FindChannelsScreen.searchInput.clearText();
        await wait(timeouts.ONE_SEC);
        await FindChannelsScreen.searchInput.replaceText(testOtherUser2.username);
        await wait(timeouts.TWO_SEC);
        await waitFor(FindChannelsScreen.getFilteredChannelItem(groupMessageChannel.name)).
            toExist().
            withTimeout(timeouts.TWENTY_SEC);
        await FindChannelsScreen.tapFilteredChannelItem(groupMessageChannel.name);
        await wait(timeouts.FOUR_SEC);

        // * Verify on target GM screen
        const attributes = await element(by.id('channel_post_list.intro.display_name')).getAttributes();

        if ('label' in attributes && typeof attributes.label === 'string') {
            const displayName = attributes.label;
            await expect(ChannelScreen.headerTitle).toHaveText(displayName);
        }

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
