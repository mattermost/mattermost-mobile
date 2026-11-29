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
    ChannelListScreen,
    ChannelScreen,
    LoginScreen,
    PinnedMessagesScreen,
    ServerScreen,
    ChannelInfoScreen,
} from '@support/ui/screen';
import {isAndroid, timeouts, wait, waitForElementToBeVisible} from '@support/utils';
import {by, expect, waitFor} from 'detox';

describe('Search - Pinned Messages', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);
    });

    beforeEach(async () => {
        // Recover from a prior test leaving Thread or Channel stacked above the list — Android
        // channel_list.screen can still exist behind channel.screen.
        if (isAndroid()) {
            for (let i = 0; i < 4; i++) {
                try {
                    // eslint-disable-next-line no-await-in-loop
                    await waitFor(ChannelListScreen.channelListScreen).
                        toBeVisible().
                        withTimeout(timeouts.TWO_SEC);
                    break;
                } catch {
                    // eslint-disable-next-line no-await-in-loop
                    await device.pressBack();
                    // eslint-disable-next-line no-await-in-loop
                    await wait(timeouts.ONE_SEC);
                }
            }
        }

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    it('MM-T4918_1 - should match elements on pinned messages screen', async () => {
        // # Open a channel screen, open channel info screen, and open pinned messages screen
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelInfoScreen.open();
        await PinnedMessagesScreen.open();

        // * Verify basic elements on pinned messages screen
        // On Android the bridge stays busy during the screen transition + ActivityIndicator
        // spinner animation + fetchPinnedPosts I/O, so waitFor().toBeVisible() never fires
        // (BridgeIdlingResource timeout). Use the polling helper instead on Android.
        const emptyTitleElement = element(by.text('No pinned messages yet'));
        if (isAndroid()) {
            await waitForElementToBeVisible(emptyTitleElement, timeouts.TWENTY_SEC);
        } else {
            await waitFor(emptyTitleElement).toBeVisible().withTimeout(timeouts.FOUR_SEC);
        }
        await expect(PinnedMessagesScreen.emptyTitle).toHaveText('No pinned messages yet');
        await expect(PinnedMessagesScreen.emptyParagraph).toHaveText('To pin important messages, long-press on a message and choose Pin To Channel. Pinned messages will be visible to everyone in this channel.');

        // # Go back to channel list screen
        await PinnedMessagesScreen.back();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
