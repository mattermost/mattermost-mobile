// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Post,
    Setup,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    LoginScreen,
    PostOptionsScreen,
    PinnedMessagesScreen,
    SavedMessagesScreen,
    ServerScreen,
    ChannelInfoScreen,
} from '@support/ui/screen';
import {getRandomId, isAndroid, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Search - Pinned Messages', () => {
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

    it('MM-T4918_5 - should be able to save/unsave a pinned message from pinned messages screen', async () => {
        // # Open a channel screen, post a message, open post options for message, tap on pin to channel option, open channel info screen, and open pinned messages screen
        const message = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);

        const {post: pinnedPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        const {postListPostItem: channelPostItem} = ChannelScreen.getPostListPostItem(pinnedPost.id, message);
        await expect(channelPostItem).toBeVisible();

        await ChannelScreen.openPostOptionsFor(pinnedPost.id, message);
        await PostOptionsScreen.pinPostOption.tap();
        await Post.waitForPostPinned(siteOneUrl, testChannel.id, pinnedPost.id);
        await ChannelInfoScreen.open();
        await PinnedMessagesScreen.open();

        // * Verify on pinned messages screen
        await PinnedMessagesScreen.toBeVisible();

        // # Open post options for pinned message, tap on save option, go back to channel list screen, and open saved messages screen
        await PinnedMessagesScreen.openPostOptionsFor(pinnedPost.id, message);
        await PostOptionsScreen.savePostOption.tap();

        await Post.waitForPostFlagged(siteOneUrl, testUser.id, pinnedPost.id);
        await PinnedMessagesScreen.back();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
        await SavedMessagesScreen.open();

        // * Verify pinned message is displayed on saved messages screen
        await SavedMessagesScreen.waitForPostInList(pinnedPost.id, message);

        // # Go back to pinned messages screen, open post options for pinned message, tap on unsave option, go back to channel list screen, and open saved messages screen
        await ChannelListScreen.open();
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelInfoScreen.open();
        await PinnedMessagesScreen.open();
        await PinnedMessagesScreen.openPostOptionsFor(pinnedPost.id, message);
        await PostOptionsScreen.unsavePostOption.tap();

        // Confirm the server dropped the flag before opening the screen, otherwise it can
        // render the stale saved list.
        await Post.waitForPostUnflagged(siteOneUrl, testUser.id, pinnedPost.id);
        await PinnedMessagesScreen.back();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
        await SavedMessagesScreen.open();

        // * Verify pinned message is not displayed anymore on saved messages screen.
        await SavedMessagesScreen.verifyPostUnsaved(pinnedPost.id);

        // # Go back to channel list screen
        await ChannelListScreen.open();
    });
});
