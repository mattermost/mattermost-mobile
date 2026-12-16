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
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    PinnedMessagesScreen,
    PostOptionsScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, waitForElementToBeVisible, waitForElementToExist, withSynchronizationDisabled} from '@support/utils';

describe('Smoke Test - Search', () => {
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
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4911_3 - should be able to display a pinned message on pinned messages screen', async () => {
        // # Open a channel screen, post a message, open post options for message, tap on pin to channel option, open channel info screen, and open pinned messages screen
        const message = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        const {postListPostItem} = ChannelScreen.getPostListPostItem(post.id, message);
        await waitForElementToBeVisible(postListPostItem, timeouts.TEN_SEC);
        await withSynchronizationDisabled(async () => {
            await ChannelScreen.openPostOptionsFor(post.id, message);
            await PostOptionsScreen.tapPinPost();
            await Post.waitForPostPinned(siteOneUrl, testChannel.id, post.id);
            await ChannelInfoScreen.open();
            await PinnedMessagesScreen.open();

            // * Verify on pinned messages screen and pinned message is displayed
            await PinnedMessagesScreen.toBeVisible();
            const {postListPostItem: pinnedPostItem} = PinnedMessagesScreen.getPostListPostItem(post.id, message);
            await waitForElementToExist(pinnedPostItem, timeouts.TEN_SEC);

            // # Go back to channel list screen
            await PinnedMessagesScreen.back();
            await ChannelInfoScreen.close();
            await ChannelScreen.back();
        });
    });
});
