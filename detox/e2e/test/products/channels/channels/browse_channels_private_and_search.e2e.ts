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
    System,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    BrowseChannelsScreen,
    ChannelScreen,
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

// Several tests here call device.reloadReactNative(), which can take 30-90s on iOS CI.
jest.setTimeout(360000);

describe('Channels - Browse Channels', () => {
    const serverOneDisplayName = 'Server 1';
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        await System.apiCheckSystemHealth(siteOneUrl);

        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // Dismiss any lingering "Removed from channel" or "Archived channel"
        await Alert.dismissChannelRemoveOrArchiveAlert();

        // The scheduled-post tutorial tooltip is shown once per user and outlives the test
        // that triggered it, and its scrim swallows taps meant for anything underneath. Clear
        // it here too so one test's leftover cannot fail the next one on an unrelated element.
        await ChannelScreen.dismissScheduledPostTooltip();

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4729_7 - should not be able to browse joined and unjoined private channel', async () => {
        // # As admin, create joined and unjoined private channels, open browse channels screen, and search for the joined private channel
        const {channel: joinedPrivateChannel} = await Channel.apiCreateChannel(siteOneUrl, {type: 'P', teamId: testTeam.id});
        const {channel: unjoinedPrivateChannel} = await Channel.apiCreateChannel(siteOneUrl, {type: 'P', teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, joinedPrivateChannel.id);
        await device.launchApp({newInstance: true});
        await ChannelListScreen.toBeVisible();
        await BrowseChannelsScreen.open();
        await BrowseChannelsScreen.searchInput.replaceText(joinedPrivateChannel.name);

        // * Verify empty search state for browse channels
        await waitFor(element(by.text(`No matches found for \u201C${joinedPrivateChannel.name}\u201D`))).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Search for the unjoined private channel
        await BrowseChannelsScreen.searchInput.replaceText(unjoinedPrivateChannel.name);

        // * Verify empty search state for browse channels
        await waitFor(element(by.text(`No matches found for \u201C${unjoinedPrivateChannel.name}\u201D`))).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen
        await BrowseChannelsScreen.close();
    });

    it('MM-T864_1 - should be able to search for a public channel, cancel search, and join via browse channels', async () => {
        // # Create an unjoined public channel to search for
        const {channel: unjoinedChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});

        // # Open browse channels screen
        await BrowseChannelsScreen.open();

        // # Type the channel name in the search input
        await BrowseChannelsScreen.searchInput.replaceText(unjoinedChannel.name);

        // * Verify channel appears in search results
        await wait(timeouts.ONE_SEC);
        await expect(BrowseChannelsScreen.getChannelItemDisplayName(unjoinedChannel.name)).toHaveText(unjoinedChannel.display_name);

        // # Clear the search input
        await BrowseChannelsScreen.searchClearButton.tap();

        // * Verify search input is cleared (flat list is visible again)
        // Use 50% threshold: on iOS 26.x the search bar area clips the flat list
        // to ~50–74% of the screen, causing the default 75% check to fail.
        await expect(BrowseChannelsScreen.flatChannelList).toBeVisible(50);

        // # Search for the channel again
        await BrowseChannelsScreen.searchInput.replaceText(unjoinedChannel.name);
        await wait(timeouts.ONE_SEC);

        // # Tap on the channel item to join
        await BrowseChannelsScreen.getChannelItem(unjoinedChannel.name).multiTap(2);
        await wait(timeouts.ONE_SEC);
        await BrowseChannelsScreen.dismissScheduledPostTooltip();

        // * Verify joined the channel and channel screen is shown
        await ChannelScreen.toBeVisible();
        await expect(ChannelScreen.headerTitle).toHaveText(unjoinedChannel.display_name);

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
