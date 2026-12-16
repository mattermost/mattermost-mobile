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
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait, waitForElementToExist} from '@support/utils';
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

    it('MM-T3240_1 - no option to Add Reaction on search results', async () => {
        // # Post a message and search for it
        const searchTerm = `noreact${getRandomId()}`;
        const message = `Message ${searchTerm}`;

        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post: searchedPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.back();

        // # Open search messages screen and search for the message
        await SearchMessagesScreen.open();
        await submitSearch(searchTerm);

        // # Get post and open post options for the search result
        await SearchMessagesScreen.openPostOptionsFor(searchedPost.id, message);

        // * Verify "Add Reaction" pick reaction button is NOT present in post options
        await expect(PostOptionsScreen.pickReactionButton).not.toExist();

        // # Close post options
        await PostOptionsScreen.close();

        // # Clear search, remove recent search item, and go back to channel list screen
        await SearchMessagesScreen.searchClearButton.tap();
        await SearchMessagesScreen.getRecentSearchItemRemoveButton(searchTerm).tap();
        await ChannelListScreen.open();
    });
});
