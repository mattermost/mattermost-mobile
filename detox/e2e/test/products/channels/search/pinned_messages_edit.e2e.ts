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
    EditPostScreen,
    LoginScreen,
    PostOptionsScreen,
    PinnedMessagesScreen,
    ServerScreen,
    ThreadScreen,
    ChannelInfoScreen,
} from '@support/ui/screen';
import {getRandomId, isAndroid, timeouts, wait, waitForElementToBeVisible} from '@support/utils';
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

    it('MM-T4918_3 - should be able to edit, reply to, and delete a pinned message from pinned messages screen', async () => {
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

        // # Open post options for pinned message and tap on edit option
        await PinnedMessagesScreen.openPostOptionsFor(pinnedPost.id, message);
        await PostOptionsScreen.editPostOption.tap();

        // * Verify on edit post screen
        await EditPostScreen.toBeVisible();

        // # Edit post message and tap save button
        const updatedMessage = `${message} edit`;
        await EditPostScreen.messageInput.replaceText(updatedMessage);
        await EditPostScreen.save();

        // * Verify post message is updated and displays edited indicator '(edited)'
        const {postListPostItem: updatedPostListPostItem} = PinnedMessagesScreen.getPostListPostItem(pinnedPost.id);

        // On Android the bridge stays busy during DB writes from the edit response,
        // so waitFor().toBeVisible() blocks on BridgeIdlingResource. Use polling instead.
        if (isAndroid()) {
            await waitForElementToBeVisible(updatedPostListPostItem, timeouts.TEN_SEC);
        } else {
            await waitFor(updatedPostListPostItem).toBeVisible().withTimeout(timeouts.FOUR_SEC);
        }
        await ChannelScreen.assertPostMessageEdited(pinnedPost.id, updatedMessage, 'pinned_page');

        // # Open post options for updated pinned message and tap on reply option
        // Post text now renders as "<message> edit (edited)", so the exact-text matcher
        // would not match; use the post-id-only matcher (same pattern as MM-T4910_3).
        await updatedPostListPostItem.longPress(timeouts.TWO_SEC);
        await PostOptionsScreen.replyPostOption.tap();

        // * Verify on thread screen
        await ThreadScreen.toBeVisible();

        // # Post a reply
        const replyMessage = `${updatedMessage} reply`;
        await ThreadScreen.postMessage(replyMessage);

        // * Verify reply is posted
        const {post: replyPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        const {postListPostItem: replyPostListPostItem} = ThreadScreen.getPostListPostItem(replyPost.id, replyMessage);
        await expect(replyPostListPostItem).toBeVisible();

        // # Go back to pinned messages screen
        await ThreadScreen.back();

        // * Verify reply count and following button
        // On Android the WatermelonDB observer + React re-render cycle after the
        // isFollowing DB write can take a few hundred ms on CI emulators.
        // Give the UI a moment to settle before polling.
        if (isAndroid()) {
            await wait(timeouts.TWO_SEC);
        }
        const {postListPostItem} = PinnedMessagesScreen.getPostListPostItem(pinnedPost.id);

        // Scope the reply-count text to the specific pinned post item: an unscoped
        // by.text('1 reply') matches multiple thread-overview instances on this screen.
        await waitForElementToBeVisible(
            element(by.id(`pinned_messages.post_list.post.${pinnedPost.id}`).
                withDescendant(by.text('1 reply'))),
            timeouts.TWO_SEC,
        );
        await PinnedMessagesScreen.verifyReplyCount(pinnedPost.id, 1);

        // # Open post options for updated pinned message and delete post
        await postListPostItem.longPress(timeouts.TWO_SEC);
        await PostOptionsScreen.deletePost({confirm: true});

        // * Verify updated pinned message is deleted
        await expect(postListPostItem).not.toExist();

        // # Go back to channel list screen
        await PinnedMessagesScreen.back();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T4918_4 - should be able to unpin a message from pinned messages screen', async () => {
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

        // # Open post options for pinned message and tap on unpin from channel option
        await PinnedMessagesScreen.openPostOptionsFor(pinnedPost.id, message);
        await PostOptionsScreen.tapUnpinPost();
        await Post.waitForPostUnpinned(siteOneUrl, testChannel.id, pinnedPost.id);

        // * Verify pinned message is not displayed anymore
        const {postListPostItem} = PinnedMessagesScreen.getPostListPostItem(pinnedPost.id, message);
        await waitFor(postListPostItem).not.toExist().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen
        await PinnedMessagesScreen.back();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
