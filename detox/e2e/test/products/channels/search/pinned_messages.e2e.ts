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
    PermalinkScreen,
    PostOptionsScreen,
    PinnedMessagesScreen,
    ServerScreen,
    ChannelInfoScreen,
} from '@support/ui/screen';
import {getRandomId, isAndroid, timeouts, wait, waitForElementToBeVisible} from '@support/utils';
import {by, expect, waitFor} from 'detox';

describe('Search - Pinned Messages', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    const pinnedText = 'Pinned';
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

    it('MM-T4918_2 - should be able to display a pinned message in pinned messages screen and navigate to message channel', async () => {
        // # Open a channel screen, post a message, open post options for message, and tap on pin to channel option
        const message = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);

        const {post} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        const {postListPostItem: channelPostItem} = ChannelScreen.getPostListPostItem(post.id, message);
        await expect(channelPostItem).toBeVisible();

        await ChannelScreen.openPostOptionsFor(post.id, message);
        await PostOptionsScreen.pinPostOption.tap();

        // * Verify pinned text is displayed on the post pre-header
        await wait(timeouts.ONE_SEC);
        const {postListPostItemPreHeaderText} = ChannelScreen.getPostListPostItem(post.id, message);
        await expect(postListPostItemPreHeaderText).toHaveText(pinnedText);

        // # Open channel info screen and open pinned messages screen
        await ChannelInfoScreen.open();
        await PinnedMessagesScreen.open();

        // * Verify on pinned messages screen and pinned message is displayed
        await PinnedMessagesScreen.toBeVisible();
        const {postListPostItem: pinnedMessagesPostListPostItem} = PinnedMessagesScreen.getPostListPostItem(post.id, message);
        await expect(pinnedMessagesPostListPostItem).toBeVisible();

        // # Tap on post and jump to recent messages
        // jumpToRecentMessages() already waits for the button to exist before tapping,
        // so the redundant waitFor() call here is not needed and would block on
        // BridgeIdlingResource on Android during the permalink navigation animation.
        await pinnedMessagesPostListPostItem.tap();
        await PermalinkScreen.jumpToRecentMessages();

        // * Verify on channel screen and pinned message is displayed
        await ChannelScreen.toBeVisible();
        const {postListPostItem: channelPostListPostItem} = ChannelScreen.getPostListPostItem(post.id, message);
        await expect(channelPostListPostItem).toBeVisible();

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
