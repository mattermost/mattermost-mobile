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
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelScreen,
    ChannelInfoScreen,
    ChannelListScreen,
    CreateOrEditChannelScreen,
    FindChannelsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    ChannelSettingsScreen,
} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, reloadApp, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Smoke Test - Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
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
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4774_4 - should be able to find and edit a channel', async () => {
        // # Open find channels screen, search for the channel to navigate to, and tap on the target channel item
        await FindChannelsScreen.open();
        await FindChannelsScreen.searchInput.replaceText(testChannel.name);
        await FindChannelsScreen.searchInput.tapReturnKey();
        await waitFor(FindChannelsScreen.getFilteredChannelItem(testChannel.name)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await FindChannelsScreen.getFilteredChannelItem(testChannel.name).tap();

        // * Verify on target channel screen
        await ChannelScreen.toBeVisible();
        await expect(ChannelScreen.headerTitle).toHaveText(testChannel.display_name);

        // # Open channel info screen, open edit channel screen, edit channel info, and save changes.
        // Use replaceText with the full final value rather than typeText to append.
        // On Android the initial caret position can land inside the pre-filled
        // header text, causing typeText('\nheader1\nheader2') to insert the new
        // lines mid-word (the test previously saw "chann\nheader1\nheader2el e06882"
        // saved as the channel header).
        const initialHeader = `Channel header: ${testChannel.display_name.toLowerCase()}`;
        const updatedHeader = `${initialHeader}\nheader1\nheader2`;
        await ChannelInfoScreen.open();
        await CreateOrEditChannelScreen.openEditChannel();
        await CreateOrEditChannelScreen.headerInput.replaceText(updatedHeader);
        await CreateOrEditChannelScreen.save();

        // * Verify on channel info screen and changes have been saved.
        try {
            await waitFor(ChannelSettingsScreen.channelSettingsScreen).toExist().withTimeout(timeouts.FOUR_SEC);
            await ChannelSettingsScreen.close();
        } catch {
            // Save may land directly on channel info.
        }
        await ChannelInfoScreen.toBeVisible();
        await waitFor(element(by.text(`Channel header: ${testChannel.display_name.toLowerCase()}\nheader1\nheader2`))).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
        await ChannelListScreen.toBeVisible();
    });

    it('MM-T4774_5 - should be able to favorite and mute a channel', async () => {
        // # Open a channel screen, open channel info screen, tap on favorite action to favorite the channel, and tap on mute action to mute the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelInfoScreen.open();
        await waitFor(ChannelInfoScreen.favoriteAction).toExist().withTimeout(timeouts.TEN_SEC);
        await ChannelInfoScreen.favoriteAction.tap();
        await ChannelInfoScreen.muteAction.tap();

        // Preference updates can stall Detox's idle timer; toExist avoids Android
        // edge-to-edge clipping of the action row below a 75% visibility threshold.
        await disableSynchronization();
        try {
            await waitFor(ChannelInfoScreen.unfavoriteAction).toExist().withTimeout(timeouts.HALF_MIN);
            await waitFor(ChannelInfoScreen.unmuteAction).toExist().withTimeout(timeouts.TEN_SEC);
        } finally {
            await enableSynchronization();
        }

        // # Tap on favorited action to unfavorite the channel and tap on muted action to unmute the channel
        await ChannelInfoScreen.unfavoriteAction.tap();
        await ChannelInfoScreen.unmuteAction.tap();

        // * Verify channel is unfavorited and unmuted
        await disableSynchronization();
        try {
            await waitFor(ChannelInfoScreen.favoriteAction).toExist().withTimeout(timeouts.HALF_MIN);
            await waitFor(ChannelInfoScreen.muteAction).toExist().withTimeout(timeouts.TEN_SEC);
        } finally {
            await enableSynchronization();
        }

        // # Go back to channel list screen
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T4774_6 - should be able to archive and leave a channel', async () => {
        // # Open a channel screen, open channel info screen, go to channel settings, and tap on archive channel option and confirm
        const {channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
        await wait(timeouts.TWO_SEC);
        await reloadApp();
        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, channel.name);
        await ChannelInfoScreen.open();
        await ChannelInfoScreen.openChannelSettings();
        await ChannelSettingsScreen.toBeVisible();
        await ChannelSettingsScreen.archivePublicChannel({confirm: true});
    });
});
