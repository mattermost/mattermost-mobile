// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

/**
 * Test Cases Included:
 * - MM-T844: RN apps: Display channel list
 * - MM-T847: RN apps: Change channel
 * - MM-T849: RN apps: Display Channel Info
 */

import {Setup} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    FindChannelsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect} from 'detox';

describe('Channel Settings - Smoke', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testUser: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T844 - RN apps: Display channel list', async () => {
        // * Verify channel list screen is visible with categorized sections
        await expect(ChannelListScreen.channelListScreen).toBeVisible();

        // * Verify "channels" category header is visible
        await expect(ChannelListScreen.getCategoryHeaderDisplayName(channelsCategory)).toBeVisible();
    });

    it('MM-T847 - RN apps: Change channel', async () => {
        // # Open the Jump to... (Find channels) screen
        await FindChannelsScreen.open();

        // # Type the full channel name and submit to trigger filtered results
        await FindChannelsScreen.searchInput.replaceText(testChannel.name);
        await FindChannelsScreen.searchInput.tapReturnKey();

        // * Verify the channel appears in the filtered list
        await waitFor(FindChannelsScreen.getFilteredChannelItem(testChannel.name)).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Tap on the channel from the filtered list
        await FindChannelsScreen.getFilteredChannelItem(testChannel.name).tap();

        // # Dismiss scheduled post tooltip if it appears on channel open
        await ChannelScreen.dismissScheduledPostTooltip();

        // * Verify the tapped channel opens in view
        await waitFor(ChannelScreen.channelScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(ChannelScreen.headerTitle).toHaveText(testChannel.display_name);

        // # Return to channel list
        await ChannelScreen.back();
    });

    it('MM-T849 - RN apps: Display Channel Info', async () => {
        // # Open a channel
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // # Tap on the channel name in the bar at the top of the screen
        await ChannelInfoScreen.open();

        // * Verify Channel Info is displayed
        await expect(ChannelInfoScreen.channelInfoScreen).toBeVisible();
        await expect(ChannelInfoScreen.publicPrivateTitleDisplayName).toBeVisible();

        // # Close channel info and go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
