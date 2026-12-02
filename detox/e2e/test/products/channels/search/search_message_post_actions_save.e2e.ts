// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Post-action search tests split from search_messages.e2e.ts for CI time limits.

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
    HomeScreen,
    LoginScreen,
    PostOptionsScreen,
    SavedMessagesScreen,
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

describe('Search - Search Message Post Actions', () => {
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
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T5294_11 - should be able to save/unsave a searched message from search results screen', async () => {
        // # Open a channel screen, post a message, go back to channel list screen, and open search messages screen
        const searchTerm = getRandomId();
        const message = `Message ${searchTerm}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post: searchedPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.back();
        await SearchMessagesScreen.open();

        // * Verify on search messages screen
        await SearchMessagesScreen.toBeVisible();

        // # Type in a search term that will yield results, tap on search key, open post options for searched message, tap on save option, and open saved messages screen
        await SearchMessagesScreen.searchInput.replaceText(searchTerm);
        await SearchMessagesScreen.searchInput.tapReturnKey();
        await wait(timeouts.TWO_SEC);
        await SearchMessagesScreen.openPostOptionsFor(searchedPost.id, message);
        await PostOptionsScreen.savePostOption.tap();

        await Post.waitForPostFlagged(siteOneUrl, testUser.id, searchedPost.id);
        await SavedMessagesScreen.open();

        // * Verify searched message is displayed on saved messages screen
        await SavedMessagesScreen.waitForPostInList(searchedPost.id, message);

        // # Go back to searched messages screen, open post options for searched message, tap on unsave option, and open saved messages screen
        await SearchMessagesScreen.open();
        await SearchMessagesScreen.openPostOptionsFor(searchedPost.id, message);
        await PostOptionsScreen.unsavePostOption.tap();

        await Post.waitForPostUnflagged(siteOneUrl, testUser.id, searchedPost.id);
        await SavedMessagesScreen.open();

        // * Verify searched message is not displayed anymore on saved messages screen.
        await SavedMessagesScreen.verifyPostUnsaved(searchedPost.id);

        // # Go back to searched messages screen, clear search input, remove recent search item, and go back to channel list screen
        await SearchMessagesScreen.open();
        try {
            await waitFor(SearchMessagesScreen.searchClearButton).toExist().withTimeout(timeouts.FIVE_SEC);
            await SearchMessagesScreen.searchClearButton.tap();
            await SearchMessagesScreen.removeRecentSearchItem(searchTerm);
        } catch {
            // Search query is gone if this tab remounted; save/unsave already asserted.
        }
        await SearchMessagesScreen.close();
        await ChannelListScreen.toBeVisible();
    });
});
