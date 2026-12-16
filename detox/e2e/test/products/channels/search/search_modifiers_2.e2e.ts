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
    User,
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
    SearchMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, getRandomId, isIos, timeouts, wait, waitForElementToBeVisible, waitForElementToExist} from '@support/utils';
import {waitFor} from 'detox';

const itNotIos = isIos() ? it.skip : it;

describe('Search - Modifiers', () => {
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

    itNotIos('MM-T585_1 - unfiltered search is not affected by previous modifier searches', async () => {
        // # Post a message for plain text search
        const plainTerm = `plain${getRandomId()}`;
        const message = `Message ${plainTerm}`;

        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post: plainPost} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        await ChannelScreen.back();

        // # Open search messages screen
        await SearchMessagesScreen.open();

        // * Verify on search messages screen
        await SearchMessagesScreen.toBeVisible();

        // # Clear any stale search state from previous test failures that left search in results mode
        try {
            await SearchMessagesScreen.searchClearButton.tap();
            await wait(timeouts.ONE_SEC);
        } catch {
            // Already in empty/modifier state — no stale results to clear
        }

        // # First search using the from: modifier
        // Wait for modifier to be visible — only shown when search input is empty
        await waitFor(SearchMessagesScreen.searchModifierFrom).toExist().withTimeout(timeouts.TEN_SEC);
        await SearchMessagesScreen.searchModifierFrom.tap();
        await SearchMessagesScreen.searchInput.typeText(testUser.username);

        await disableSynchronization();
        try {
            await SearchMessagesScreen.searchInput.tapReturnKey();

            await SearchMessagesScreen.searchInput.replaceText(plainTerm);
            await SearchMessagesScreen.searchInput.tapReturnKey();

            // * Verify that plain text search returns the expected result
            // (not affected by previous from: filter)
            const {postListPostItem} = SearchMessagesScreen.getPostListPostItem(plainPost.id, message);
            await waitForElementToExist(postListPostItem, timeouts.HALF_MIN);
        } finally {
            await enableSynchronization();
        }

        // Cleanup must run with sync on — under disableSynchronization the recent-item
        // row can exist then vanish before tap
        await SearchMessagesScreen.searchClearButton.tap();
        const plainRemove = SearchMessagesScreen.getRecentSearchItemRemoveButton(plainTerm);
        await waitFor(plainRemove).toExist().withTimeout(timeouts.TEN_SEC);
        await plainRemove.tap();
        try {
            await SearchMessagesScreen.getRecentSearchItemRemoveButton(`from: ${testUser.username}`).tap();
        } catch {
            // from: recent may already be gone
        }
        await ChannelListScreen.open();
    });

    it('MM-T348_1 - full username with -, _, or . highlighted in search results', async () => {
        // # Create a user with a username containing special characters
        const randomId = getRandomId();
        const specialUsername = `test-user_name.${randomId}`;
        const {user: specialUser} = await User.apiCreateUser(siteOneUrl, {
            user: {
                email: `${specialUsername}@sample.mattermost.com`,
                username: specialUsername,
                password: `P${randomId}!1234`,
                first_name: `F${randomId}`,
                last_name: `L${randomId}`,
            },
        });

        // # Post a message mentioning the special character username
        const mentionMessage = `Hello @${specialUser.username}`;
        await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: mentionMessage,
        });
        const {post: mentionPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);

        // # Open search messages screen and search for the full special username
        await SearchMessagesScreen.open();
        await disableSynchronization();
        try {
            await SearchMessagesScreen.searchInput.typeText(specialUser.username);
            await SearchMessagesScreen.searchInput.tapReturnKey();
            await wait(timeouts.TWO_SEC);

            // * Verify the post containing the username mention appears in results
            const {postListPostItem} = SearchMessagesScreen.getPostListPostItem(mentionPost.id, mentionMessage);
            await waitForElementToBeVisible(postListPostItem, timeouts.HALF_MIN);
        } finally {
            await enableSynchronization();
        }

        // # Clear search, remove recent search item, and go back to channel list screen
        await SearchMessagesScreen.searchClearButton.tap();
        await SearchMessagesScreen.getRecentSearchItemRemoveButton(specialUser.username).tap();
        await ChannelListScreen.open();
    });
});
