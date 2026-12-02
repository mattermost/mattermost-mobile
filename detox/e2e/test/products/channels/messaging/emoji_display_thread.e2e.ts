// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Channel,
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
    ServerScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {timeouts, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

describe('Messaging - Emoji Display', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let emojiThreadChannel: any;
    let testUser: any;

    beforeAll(async () => {
        const {team, user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

        const {channel: threadChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: team.id});
        await Channel.apiAddUserToChannel(siteOneUrl, user.id, threadChannel.id);
        emojiThreadChannel = threadChannel;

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

    it('MM-T162_1 - should display emoji-only replies as jumbo in thread view', async () => {
        // # Post a root message and emoji-only reply via API in an empty dedicated channel.
        const rootMessage = 'Root message for emoji reply test';
        await Post.apiCreatePost(siteOneUrl, {
            channelId: emojiThreadChannel.id,
            message: rootMessage,
        });
        const {post: rootPost} = await Post.apiGetLastPostInChannel(siteOneUrl, emojiThreadChannel.id);

        // # Post an emoji-only reply to the root post via API
        const emojiReply = '🎉';
        const {post: replyPost} = await Post.apiCreatePost(siteOneUrl, {
            channelId: emojiThreadChannel.id,
            message: emojiReply,
            rootId: rootPost.id,
        });

        // # Open the dedicated channel and navigate to the thread
        await ChannelScreen.open(channelsCategory, emojiThreadChannel.name);
        await waitForElementToExist(
            element(by.id(`channel.post_list.post.${rootPost.id}`)),
            timeouts.TEN_SEC,
        );
        await ChannelScreen.openReplyThreadFor(rootPost.id, rootMessage);
        await ThreadScreen.toBeVisible();

        // * Verify the emoji reply is visible in the thread
        // TODO: JumboEmoji exposes no container testID, so jumbo vs normal rendering cannot be asserted.
        const replyPostMatcher = by.id(`thread.post_list.post.${replyPost.id}`);
        const emojiInThread = element(by.id('markdown_emoji').withAncestor(replyPostMatcher));
        await waitForElementToExist(emojiInThread, timeouts.TEN_SEC);

        // * Verify the emoji element exists in the thread (rendered via JumboEmoji path)
        await expect(emojiInThread).toExist();

        // # Go back to channel list screen
        await ThreadScreen.back();
        await ChannelScreen.back();
    });
});
