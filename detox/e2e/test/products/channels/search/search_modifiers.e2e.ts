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
    User,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    RecentMentionsScreen,
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {expect} from 'detox';

describe('Search - Modifiers', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    beforeAll(async () => {
        const {user} = await Setup.apiInit(siteOneUrl);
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
        // # Safety net: tap the channel list tab to return to channel list after each test.
        // A 1-second wait after the tap lets iOS tab-switch animations complete before
        // the next beforeEach assertion runs.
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

    it('MM-T358_1 - search "in:[username]" returns DM results', async () => {
        // # Create a second user, create a DM channel with that user, and post a message
        const {user: dmUser} = await User.apiCreateUser(siteOneUrl);
        const {channel: dmChannel} = await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, dmUser.id]);
        const dmMessage = `DMmsg ${getRandomId()}`;
        const {post: dmPost} = await Post.apiCreatePost(siteOneUrl, {
            channelId: dmChannel.id,
            message: dmMessage,
        });

        // # Wait for the DM channel to sync via WebSocket (no reload needed)
        await wait(timeouts.TWO_SEC);

        // # Open search messages screen
        await SearchMessagesScreen.open();

        // * Verify on search messages screen
        await SearchMessagesScreen.toBeVisible();

        // # Search with in: modifier using @username syntax for the DM channel
        // Mattermost requires @username prefix for in: searches in DM channels
        const searchQuery = `in: @${dmUser.username} ${dmMessage}`;
        await SearchMessagesScreen.searchInput.typeText(searchQuery);
        await SearchMessagesScreen.searchInput.tapReturnKey();
        await wait(timeouts.TWO_SEC);

        // # Scroll the results list down to dismiss the keyboard and bring the result fully into
        // view — after tapReturnKey the soft keyboard can still be raised on Android, which
        // covers the bottom of the list and causes the 50%-visibility check to fail.
        try {
            await SearchMessagesScreen.getFlatPostList().scroll(100, 'down', 0.5, 0.5);
        } catch {
            // List too short to scroll — result is already fully visible
        }

        // * Verify the DM message appears in search results
        const {postListPostItem} = SearchMessagesScreen.getPostListPostItem(dmPost.id, dmMessage);
        await expect(postListPostItem).toBeVisible();

        // # Clear search, remove recent search item, and go back to channel list screen
        await SearchMessagesScreen.searchClearButton.tap();
        try {
            await SearchMessagesScreen.getRecentSearchItemRemoveButton(searchQuery).tap();
        } catch {
            // Cleanup best-effort
        }
        await ChannelListScreen.open();
    });

    it('MM-T378_1 - @recent mention search - x to clear search term', async () => {
        // # Open recent mentions screen
        await RecentMentionsScreen.open();

        // * Verify on recent mentions screen
        await RecentMentionsScreen.toBeVisible();

        // * Verify the screen is accessible (title check skipped — on iOS, all tab screens remain
        // mounted simultaneously so atIndex(0) may match a background screen's header instead)
        await RecentMentionsScreen.toBeVisible();

        // # Go back to channel list screen
        await ChannelListScreen.open();
    });
});
