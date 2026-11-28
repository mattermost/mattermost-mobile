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
    EditPostScreen,
    HomeScreen,
    LoginScreen,
    PostOptionsScreen,
    SavedMessagesScreen,
    ServerScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, getRandomId, timeouts, waitForElementToBeVisible} from '@support/utils';
import {by, waitFor} from 'detox';

describe('Search - Saved Messages', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testUser: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testUser = user;

        // # Assert server baseline (CRT always_on, ThreadAutoFollow) for thread UI.
        await assertServerBaseline(siteOneUrl, [
            'ServiceSettings.CollapsedThreads',
            'ServiceSettings.ThreadAutoFollow',
        ]);

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4910_3 - should be able to edit, reply to, and delete a saved message from saved messages screen', async () => {
        // # Open a channel screen, post a message, open post options for message, tap on save option, go back to channel list screen, and open saved messages screen
        const message = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);

        const {post: savedPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.openPostOptionsFor(savedPost.id, message);
        await PostOptionsScreen.savePostOption.tap();

        // Flagged-posts index lag varies; wait for the server to catch up.
        await Post.waitForPostFlagged(siteOneUrl, testUser.id, savedPost.id);
        await ChannelScreen.back();
        await SavedMessagesScreen.open();

        // * Verify on saved messages screen
        await SavedMessagesScreen.toBeVisible();

        // # Open post options for saved message and tap on edit option
        await SavedMessagesScreen.openPostOptionsFor(savedPost.id, message);
        await PostOptionsScreen.editPostOption.tap();

        // * Verify on edit post screen
        await EditPostScreen.toBeVisible();

        // # Edit post message and tap save button
        const updatedMessage = `${message} edit`;
        await EditPostScreen.messageInput.replaceText(updatedMessage);
        await EditPostScreen.save();

        // * Verify post message is updated and displays edited indicator '(edited)'
        await ChannelScreen.assertPostMessageEdited(savedPost.id, updatedMessage, 'saved_messages_page');

        // # Open post options for updated saved message and tap on reply option
        const {postListPostItem} = SavedMessagesScreen.getPostListPostItem(savedPost.id);
        await postListPostItem.longPress(timeouts.TWO_SEC);
        await PostOptionsScreen.replyPostOption.tap();

        // * Verify on thread screen
        await ThreadScreen.toBeVisible();

        // # Post a reply
        const replyMessage = `${updatedMessage} reply`;
        await ThreadScreen.postMessage(replyMessage);

        // * Verify reply is posted
        const {post: replyPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        const {postListPostItem: replyPostListPostItem} = ThreadScreen.getPostListPostItem(replyPost.id, replyMessage);
        await waitForElementToBeVisible(replyPostListPostItem, timeouts.FOUR_SEC);

        // # Go back to saved messages screen
        await ThreadScreen.back();

        // * Verify reply count and thread follow control on the saved message
        await waitForElementToBeVisible(element(by.text('1 reply')), timeouts.TWO_SEC);

        // Reply auto-follows (ThreadAutoFollow). Assert the Following control, not
        // by.text('Follow'), which misses the Following label during the local flash.
        await waitForElementToBeVisible(
            element(by.id('post_footer.following_thread.button')),
        );

        // # Open post options for updated saved message and delete post
        await postListPostItem.longPress(timeouts.TWO_SEC);
        await PostOptionsScreen.deletePost({confirm: true});

        // * Verify updated saved message is deleted
        await waitFor(postListPostItem).not.toExist().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen
        await SavedMessagesScreen.close();
    });

    it('MM-T4910_4 - should be able to unsave a message from saved messages screen', async () => {
        // # Open a channel screen, post a message, open post options for message, tap on save option, go back to channel list screen, and open saved messages screen
        const message = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);

        const {post: savedPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        const {postListPostItem: channelPostListPostItem} = ChannelScreen.getPostListPostItem(savedPost.id, message);
        await waitForElementToBeVisible(channelPostListPostItem);
        await ChannelScreen.openPostOptionsFor(savedPost.id, message);
        await PostOptionsScreen.savePostOption.tap();
        await Post.waitForPostFlagged(siteOneUrl, testUser.id, savedPost.id);
        await ChannelScreen.back();
        await SavedMessagesScreen.open();
        await SavedMessagesScreen.waitForPostInList(savedPost.id, message);

        // * Verify on saved messages screen
        await SavedMessagesScreen.toBeVisible();

        // # Open post options for saved message and tap on unsave option
        await disableSynchronization();
        try {
            await SavedMessagesScreen.openPostOptionsFor(savedPost.id, message);
        } finally {
            await enableSynchronization();
        }
        await PostOptionsScreen.unsavePostOption.tap();

        // * Verify saved message is not displayed anymore
        await SavedMessagesScreen.verifyPostUnsaved(savedPost.id);

        // # Go back to channel list screen
        await SavedMessagesScreen.close();
    });
});
