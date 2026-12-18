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
import {assertServerBaseline} from '@support/server_baseline';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    GlobalThreadsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, withSynchronizationDisabled} from '@support/utils';
import {waitFor} from 'detox';

describe('Threads - Reply to Thread', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        // # Assert server baseline (CRT always_on, ThreadAutoFollow) for thread UI.
        await assertServerBaseline(siteOneUrl, [
            'ServiceSettings.CollapsedThreads',
            'ServiceSettings.ThreadAutoFollow',
        ]);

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

    it('MM-T4809_2 - should be able to reply to a thread by opening thread', async () => {
        // # Create a thread, go back to channel list screen, and then go to global threads screen
        const parentMessage = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post: parentPost} = await ChannelScreen.postMessageAndVerify(parentMessage, testChannel.id, siteOneUrl);
        const {postListPostItem} = ChannelScreen.getPostListPostItem(parentPost.id, parentMessage);
        await waitFor(postListPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelScreen.openReplyThreadFor(parentPost.id, parentMessage);
        const replyMessage = `${parentMessage} reply`;
        await ThreadScreen.postMessage(replyMessage);

        // the shared post helper appends a newline to the first reply
        const {post: firstReply} = await Post.apiFindPostInChannelByMessage(siteOneUrl, testChannel.id, replyMessage);
        if (firstReply?.message.trim() !== replyMessage) {
            throw new Error('the first reply did not reach the server');
        }

        await ThreadScreen.back();
        await ChannelScreen.back();
        await GlobalThreadsScreen.open();

        // * Verify thread is displayed
        // Use waitFor to handle iOS CI where the thread item may take a moment to appear
        // in the global threads list after the initial thread creation.
        await waitFor(GlobalThreadsScreen.getThreadItem(parentPost.id)).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // global threads can keep javascript timers active while a thread is visible
        await withSynchronizationDisabled(async () => {
            await GlobalThreadsScreen.getThreadItem(parentPost.id).tap();
            await ThreadScreen.toBeVisible();
            await waitFor(ThreadScreen.postInput).toBeVisible().withTimeout(timeouts.TEN_SEC);

            // # compose a second reply with the keyboard open
            const newReplyMessage = `${parentMessage} new reply`;
            await ThreadScreen.postInput.tap();
            await ThreadScreen.postInput.replaceText(newReplyMessage);
            await waitFor(ThreadScreen.postInput).toBeFocused().withTimeout(timeouts.FIVE_SEC);

            // * the most recent reply and send action should both be visible
            const {postListPostItem: previousReply} = ThreadScreen.getPostListPostItem(firstReply.id);
            await waitFor(previousReply).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(ThreadScreen.sendButton).toBeVisible().withTimeout(timeouts.FIVE_SEC);
            await ThreadScreen.sendButton.tap();
            await waitFor(ThreadScreen.sendButtonDisabled).toBeVisible().withTimeout(timeouts.FIVE_SEC);

            // * match the server reply to the post on screen
            const {post: newReplyPost} = await Post.apiFindPostInChannelByMessage(siteOneUrl, testChannel.id, newReplyMessage, {exact: true});
            const {postListPostItem: newReplyPostItem} = ThreadScreen.getPostListPostItem(newReplyPost.id, newReplyMessage);
            await waitFor(newReplyPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

            // # return to the channel list
            await ThreadScreen.back();
            await GlobalThreadsScreen.toBeVisible();
            await GlobalThreadsScreen.back();
        });
    });
});
