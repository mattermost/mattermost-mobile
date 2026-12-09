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
import {
    ChannelScreen,
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    ChannelInfoScreen,
} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {waitFor} from 'detox';

describe('Channels - Channel Info', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);

        // Ensure the channel has propagated to the sidebar before any test body runs.
        await ChannelListScreen.waitForSidebarPublicChannelDisplayNameVisible(testChannel.name);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4928_2 - should be able to view channel info by tapping intro channel info action', async () => {
        // # Open a channel screen and tap on intro channel info action
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.tapIntroChannelInfoAction({category: channelsCategory, channelName: testChannel.name});

        // * Verify on channel info screen
        await ChannelInfoScreen.toBeVisible();

        // # Go back to channel list screen
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T4928_3 - should be able to view channel info from channel quick actions', async () => {
        // # Open a channel screen, tap on channel quick actions button, and tap on channel info action
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await waitFor(ChannelScreen.channelQuickActionsButton).
            toBeVisible().
            withTimeout(timeouts.TEN_SEC);
        await ChannelScreen.channelQuickActionsButton.tap();
        await waitFor(ChannelScreen.channelInfoQuickAction).
            toBeVisible().
            withTimeout(timeouts.TEN_SEC);
        await ChannelScreen.channelInfoQuickAction.tap();

        // * Verify on channel info screen
        await ChannelInfoScreen.toBeVisible();

        // # Go back to channel list screen
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
