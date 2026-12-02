// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Autocomplete} from '@support/ui/component';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait, waitForElementToBeVisible, waitForElementToExist} from '@support/utils';

describe('Search - Search Messages', () => {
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
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        try {
            await waitForElementToExist(SearchMessagesScreen.searchClearButton, timeouts.TWO_SEC);
            await SearchMessagesScreen.searchClearButton.tap();
        } catch {
            // Search screen not open, or the input is already empty — nothing to clear.
        }

        try {
            await SearchMessagesScreen.close();
        } catch {
            // channel-list tab not reachable (modal/channel screen) — back out first.
            try {
                await ChannelScreen.back();
            } catch {
                // ignore — fall through to the assertion below.
            }
        }
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T5294_3 - should be able to search messages in a specific channel', async () => {
        // # Open a channel screen, post a message, go back to channel list screen, and open search messages screen
        const message = `Message ${getRandomId()}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.back();
        await SearchMessagesScreen.open();

        // * Verify on search messages screen
        await SearchMessagesScreen.toBeVisible();

        // # Tap on in-search-modifier, type in channel name, tap on channel mention autocomplete, and tap on search key
        // Corner-tap: the search modifier row's center is obscured by the search
        // modal's UITransitionView (same workaround as PostOptionsScreen.deletePost).
        await SearchMessagesScreen.searchModifierIn.tap({x: 1, y: 1});
        await SearchMessagesScreen.searchInput.typeText(testChannel.name);
        const {
            channelMentionItem,
            channelMentionItemChannelDisplayName,
        } = Autocomplete.getChannelMentionItem(testChannel.name);
        await Autocomplete.tapSuggestion(channelMentionItem, channelMentionItemChannelDisplayName);
        await SearchMessagesScreen.searchInput.tapReturnKey();
        await wait(timeouts.TWO_SEC);

        // * Verify search results contain messages in channel. A one-shot expect races the
        // search request: on Android CI the results loader was still up 1.25s after the
        // return key (run 34084253311, failing on every attempt), so poll instead.
        const {postListPostItem} = SearchMessagesScreen.getPostListPostItem(post.id, message);
        await waitForElementToBeVisible(postListPostItem, timeouts.TEN_SEC);

        // # Clear search input, remove recent search item, and go back to channel list screen
        await SearchMessagesScreen.searchClearButton.tap();
        await SearchMessagesScreen.removeRecentSearchItem(`channel: ${testChannel.name}`);
        await SearchMessagesScreen.close();
        await ChannelListScreen.toBeVisible();
    });
});
