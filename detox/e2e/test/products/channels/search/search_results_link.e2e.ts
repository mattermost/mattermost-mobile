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
    HomeScreen,
    LoginScreen,
    PermalinkScreen,
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait, waitForElementToBeVisible, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

describe('Search - Result Interactions', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testUser: any;

    const submitSearch = async (term: string) => {
        await SearchMessagesScreen.searchInput.tap();
        await SearchMessagesScreen.searchInput.replaceText(term);
        await SearchMessagesScreen.searchInput.tapReturnKey();
        const flatList = SearchMessagesScreen.getFlatPostList();
        try {
            await flatList.scroll(100, 'down');
        } catch {
            // Keyboard already dismissed or results not yet rendered
        }
        await waitForElementToExist(flatList, timeouts.TWENTY_SEC);
        return flatList;
    };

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

    afterEach(async () => {
        try {
            await waitForElementToExist(SearchMessagesScreen.searchCancelButton, timeouts.TWO_SEC);
            await SearchMessagesScreen.searchCancelButton.tap();
        } catch {
            // Not on search
        }
        try {
            await HomeScreen.channelListTab.tap();
        } catch {
            // Best-effort
        }
        await wait(timeouts.ONE_SEC);
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T380_1 - link opens for post not displaying in center', async () => {
        // # Post a message in the test channel
        const searchTerm = `jumptest${getRandomId()}`;
        const message = `Message ${searchTerm}`;

        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post: postedMessage} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.back();

        // # Open search messages screen and search for the posted message
        await SearchMessagesScreen.open();
        await submitSearch(searchTerm);

        // * Verify post result is visible
        const {postListPostItem} = SearchMessagesScreen.getPostListPostItem(postedMessage.id, message);
        await waitForElementToBeVisible(postListPostItem, timeouts.HALF_MIN);

        // # Tap the post to navigate to it via permalink
        await postListPostItem.tap();

        // * Verify on permalink screen
        await PermalinkScreen.toBeVisible();

        // # Jump to recent messages
        await PermalinkScreen.jumpToRecentMessages();

        // * Verify on channel screen with the post visible
        await ChannelScreen.toBeVisible();
        const {postListPostItem: channelPostItem} = ChannelScreen.getPostListPostItem(postedMessage.id, message);
        await expect(channelPostItem).toBeVisible();

        // # Go back to channel list screen
        await ChannelScreen.back();
        await ChannelListScreen.open();
    });
});
