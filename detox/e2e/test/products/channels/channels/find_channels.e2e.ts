// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup} from '@support/server_api';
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
import {timeouts, wait, waitForElementToHaveText} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Channels - Find Channels', () => {
    const serverOneDisplayName = 'Server 1';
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
        await Alert.dismissChannelRemoveOrArchiveAlert();

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4907_1 - should match elements on find channels screen', async () => {
        // # Open find channels screen
        await FindChannelsScreen.open();

        // * Verify basic elements on find channels screen
        await expect(FindChannelsScreen.closeButton).toBeVisible();
        await expect(FindChannelsScreen.searchInput).toBeVisible();
        await expect(FindChannelsScreen.sectionUnfilteredChannelList).toExist();

        // # Go back to channel list screen
        await FindChannelsScreen.close();
    });

    it('MM-T4907_2 - should be able to find and navigate to a public channel', async () => {
        // # Open find channels screen and search for a public channel to navigate to
        await FindChannelsScreen.open();
        await FindChannelsScreen.searchInput.typeText(testChannel.display_name);

        // # Tap on the target public channel item
        await FindChannelsScreen.getFilteredChannelItem(testChannel.name).tap();
        await wait(timeouts.FOUR_SEC);

        // * Verify on target public channel screen
        await verifyDetailsOnChannelScreen(testChannel.display_name);

        // # Go back to channel list screen
        await ChannelScreen.back();
    });

    it('MM-T4907_3 - should display empty search state for find channels', async () => {
        // # Open find channels screen and search for a non-existent channel
        const searchTerm = 'blahblahblahblah';
        await FindChannelsScreen.open();
        await FindChannelsScreen.searchInput.typeText(searchTerm);

        // * Verify empty search state for find channels
        await wait(timeouts.TWO_SEC);
        await expect(element(by.text(`No matches found for “${searchTerm}”`))).toBeVisible();
        await expect(element(by.text('Check the spelling or try another search.'))).toBeVisible();
        await FindChannelsScreen.searchInput.clearText();

        // # Go back to channel list screen
        await FindChannelsScreen.close();
    });
});

async function verifyDetailsOnChannelScreen(display_name: string) {
    await wait(timeouts.TWO_SEC);

    // Try to close scheduled post tooltip if it exists
    try {
        await waitFor(ChannelScreen.scheduledPostTooltipCloseButton).toBeVisible().withTimeout(timeouts.ONE_SEC);
        await ChannelScreen.scheduledPostTooltipCloseButton.tap();
    } catch (error) {
        // Tooltip not visible, continue
    }

    await ChannelScreen.toBeVisible();
    await expect(ChannelScreen.headerTitle).toHaveText(display_name);
    await waitForElementToHaveText(ChannelScreen.introDisplayName, display_name, timeouts.HALF_MIN);
}
