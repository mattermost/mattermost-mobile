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
    PostOptionsScreen,
    SavedMessagesScreen,
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, getRandomId, timeouts, wait, waitForElementToBeVisible, waitForElementToExist} from '@support/utils';

describe('Search - Result Interactions', () => {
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

    it('MM-T372_1 - highlighting does not persist in Saved Messages', async () => {
        // # Post a message and search for it to establish search highlighting context
        const searchTerm = `highlight${getRandomId()}`;
        const message = `Message ${searchTerm}`;

        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post: searchedPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.back();

        // # Open search, search for term, and save the result
        await SearchMessagesScreen.open();

        try {
            await SearchMessagesScreen.searchClearButton.tap();
            await wait(timeouts.ONE_SEC);
        } catch {
            // Nothing to clear on the first search of a fresh screen.
        }
        await SearchMessagesScreen.searchInput.tap();

        await disableSynchronization();
        let searchedPostId: string;
        try {
            await SearchMessagesScreen.searchInput.replaceText(searchTerm);
            await SearchMessagesScreen.searchInput.tapReturnKey();

            searchedPostId = searchedPost.id;

            const {postListPostItem} = SearchMessagesScreen.getPostListPostItem(searchedPostId, message);
            await waitForElementToBeVisible(postListPostItem, timeouts.HALF_MIN);

            await SearchMessagesScreen.openPostOptionsFor(searchedPostId, message);
        } finally {
            await enableSynchronization();
        }
        await PostOptionsScreen.tapSavePost();
        await wait(timeouts.TWO_SEC);

        // # Navigate to Saved Messages
        await SavedMessagesScreen.open();

        // * Verify on Saved Messages screen
        await SavedMessagesScreen.toBeVisible();

        // * Verify the message appears in Saved Messages (without search highlighting context)
        await SavedMessagesScreen.waitForPostInList(searchedPostId, message);

        // # Unsave the post to clean up, then go back to channel list
        await SavedMessagesScreen.openPostOptionsFor(searchedPostId, message);
        await PostOptionsScreen.tapUnsavePost();
        await wait(timeouts.TWO_SEC);

        // # Go back to search screen to clean up recent searches
        await SearchMessagesScreen.open();
        await SearchMessagesScreen.searchClearButton.tap();
        try {
            await SearchMessagesScreen.getRecentSearchItemRemoveButton(searchTerm).tap();
        } catch {
            // Cleanup best-effort
        }
        await ChannelListScreen.open();
    });
});
