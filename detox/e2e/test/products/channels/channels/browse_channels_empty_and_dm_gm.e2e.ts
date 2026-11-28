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
    Team,
    User,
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
import {isAndroid, timeouts, wait, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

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

    it('MM-T4729_3 - should display empty search state for browse channels', async () => {
        // # Open browse channels screen and search for a non-existent channel
        const searchTerm = 'blahblahblahblah';
        await BrowseChannelsScreen.open();
        await BrowseChannelsScreen.searchInput.replaceText(searchTerm);

        // * Verify empty search state for browse channels
        await wait(timeouts.ONE_SEC);
        if (isAndroid()) {
            await waitForElementToExist(element(by.text(`No matches found for \u201C${searchTerm}\u201D`)), timeouts.HALF_MIN);
            await waitForElementToExist(element(by.text('Check the spelling or try another search.')), timeouts.HALF_MIN);
        } else {
            await expect(element(by.text(`No matches found for \u201C${searchTerm}\u201D`))).toBeVisible();
            await expect(element(by.text('Check the spelling or try another search.'))).toBeVisible();
        }

        // # Go back to channel list screen
        await BrowseChannelsScreen.close();
    });

    it('MM-T4729_4 - should not be able to browse direct and group message channels', async () => {
        // # Create direct and group message channels, open browse channels screen, and search for the direct message channel
        const {user: testOtherUser1} = await User.apiCreateUser(siteOneUrl, {prefix: 'a'});
        await Team.apiAddUserToTeam(siteOneUrl, testOtherUser1.id, testTeam.id);
        const {user: testOtherUser2} = await User.apiCreateUser(siteOneUrl, {prefix: 'b'});
        await Team.apiAddUserToTeam(siteOneUrl, testOtherUser2.id, testTeam.id);
        await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, testOtherUser1.id]);
        await Channel.apiCreateGroupChannel(siteOneUrl, [testUser.id, testOtherUser1.id, testOtherUser2.id]);
        await BrowseChannelsScreen.open();
        await BrowseChannelsScreen.searchInput.replaceText(testOtherUser1.username);

        // * Verify empty search state for browse channels
        // On Android edge-to-edge, empty-state text may have <50% visible area. Use toExist().
        await wait(timeouts.ONE_SEC);
        if (isAndroid()) {
            await waitForElementToExist(element(by.text(`No matches found for \u201C${testOtherUser1.username}\u201D`)), timeouts.HALF_MIN);
        } else {
            await expect(element(by.text(`No matches found for \u201C${testOtherUser1.username}\u201D`))).toBeVisible();
        }

        // # Search for the group message channel
        await BrowseChannelsScreen.searchInput.replaceText(testOtherUser2.username);

        // * Verify empty search state for browse channels
        if (isAndroid()) {
            await waitForElementToExist(element(by.text(`No matches found for \u201C${testOtherUser2.username}\u201D`)), timeouts.HALF_MIN);
        } else {
            await expect(element(by.text(`No matches found for \u201C${testOtherUser2.username}\u201D`))).toBeVisible();
        }

        // # Go back to channel list screen
        await BrowseChannelsScreen.close();
    });
});
