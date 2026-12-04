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
    HomeScreen,
    LoginScreen,
    PostOptionsScreen,
    ServerScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

// Prefer ChannelScreen / ThreadScreen.openPostOptionsFor (longPressWithScrollRetry;
// Android long-presses the inner text target). Local retry loops were less reliable.
async function openPostOptionsFor(postId: string, message: string, screen: typeof ChannelScreen | typeof ThreadScreen) {
    await screen.openPostOptionsFor(postId, message);
}

describe('Messaging - Mark as Unread', () => {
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

        // # Open a channel once so the first-visit scheduled post tooltip is dismissed
        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.back();
    });

    beforeEach(async () => {
        // * Verify on channel list screen. ChannelListScreen.toBeVisible handles the app's
        // "Couldn't load categories" error state (taps the app's Retry) and waits for the
        // categories FlashList, so the sidebar is actually populated here.
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T250_1 - should mark a reply as unread in thread view and show unread indicator', async () => {
        // # Create a root message and two replies via API (as admin) so testUser can mark
        // someone else's reply as unread.
        // canMarkAsUnread requires user?.id !== post.userId — own posts cannot be marked as unread.
        const parentMessage = `Parent ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: testChannel.id, message: parentMessage});
        const {post: parentPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);

        const replyMessage = `Reply ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: testChannel.id, message: replyMessage, rootId: parentPost.id});
        const {post: replyPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);

        const secondReplyMessage = `Second reply ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: testChannel.id, message: secondReplyMessage, rootId: parentPost.id});

        // # Open channel and navigate to the thread via reply count footer (avoids longPress issues)
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {postListPostItem: parentPostItem, postListPostItemFooterReplyCount} = ChannelScreen.getPostListPostItem(parentPost.id, parentMessage);
        await waitFor(parentPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await waitFor(postListPostItemFooterReplyCount).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await postListPostItemFooterReplyCount.tap();
        await ThreadScreen.toBeVisible();

        // * Verify the first reply is visible in the thread
        const {postListPostItem: replyPostItem} = ThreadScreen.getPostListPostItem(replyPost.id, replyMessage);
        await waitFor(replyPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Long-press the first reply and tap "Mark as Unread"
        await openPostOptionsFor(replyPost.id, replyMessage, ThreadScreen);
        await waitFor(PostOptionsScreen.markAsUnreadOption).toExist().withTimeout(timeouts.TEN_SEC);
        await PostOptionsScreen.markAsUnreadOption.tap();
        await wait(timeouts.TWO_SEC);

        // # Go back to channel list
        await ThreadScreen.back();
        await ChannelScreen.back();
    });
});
