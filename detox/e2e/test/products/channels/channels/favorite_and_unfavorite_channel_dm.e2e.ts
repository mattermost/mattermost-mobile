// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Channel,
    Setup,
    Team,
    User,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelScreen,
    ChannelListScreen,
    CreateDirectMessageScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {isAndroid, timeouts, waitForElementToExist} from '@support/utils';
import {expect, waitFor} from 'detox';

const itNotAndroid = isAndroid() ? it.skip : it;

describe('Channels - Favorite and Unfavorite Channel', () => {
    const serverOneDisplayName = 'Server 1';
    const favoritesCategory = 'favorites';
    const directMessagesCategory = 'direct_messages';
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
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

    itNotAndroid('MM-T4929_3 - should be able to favorite/unfavorite a direct message channel from channel intro', async () => {
        // # Open a direct message channel screen, post a message, tap on intro favorite action to favorite the channel, and go back to channel list screen
        const {user: newUser} = await User.apiCreateUser(siteOneUrl);
        await Team.apiAddUserToTeam(siteOneUrl, newUser.id, testTeam.id);
        const {channel: directMessageChannel, error: dmError} = await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, newUser.id]);
        if (!directMessageChannel?.name) {
            // Fail at the cause. Without this the undefined channel is only noticed 13 lines
            // later as "Cannot read properties of undefined (reading 'name')", which reads
            // like a sidebar defect instead of a failed fixture.
            throw new Error(`apiCreateDirectChannel did not return a channel: ${JSON.stringify(dmError)}`);
        }
        await CreateDirectMessageScreen.open();
        await CreateDirectMessageScreen.closeTutorial();
        await CreateDirectMessageScreen.searchInput.replaceText(newUser.username);

        // Wait for the FlatList to commit the user item's testID to the native
        // view hierarchy before tapping — on Android the list render can lag
        // behind the search input, causing the testID lookup to fail.
        await waitFor(CreateDirectMessageScreen.getUserItem(newUser.id)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await CreateDirectMessageScreen.getUserItem(newUser.id).tap();
        await CreateDirectMessageScreen.startButton.tap();
        await ChannelScreen.postMessage('test');
        await ChannelScreen.back();
        const dmDisplayName = ChannelListScreen.getChannelItemDisplayName(directMessagesCategory, directMessageChannel.name);
        await waitFor(dmDisplayName).toHaveText(newUser.username).withTimeout(timeouts.TWENTY_SEC);
        await dmDisplayName.tap();

        // Same footer, same mount delay as the channel-info intro action, so use the same
        // ceiling. Ten seconds was the odd one out across the three intro call sites and is
        // the one that has been seen losing the race to the post list (1 in 12 locally).
        await waitFor(ChannelScreen.introFavoriteAction).toBeVisible().withTimeout(timeouts.HALF_MIN);
        await ChannelScreen.introFavoriteAction.tap();
        await ChannelScreen.back();

        // * Verify direct message channel is listed under favorites category
        await ChannelListScreen.ensureCategoryExpanded(favoritesCategory);
        await waitForElementToExist(ChannelListScreen.getChannelItemDisplayName(favoritesCategory, directMessageChannel.name), timeouts.TWENTY_SEC);
        await expect(ChannelListScreen.getChannelItemDisplayName(favoritesCategory, directMessageChannel.name)).toHaveText(newUser.username);

        // # Go back to the favorited direct message channel, tap on intro favorited action to unfavorite the direct message channel, and go back to channel list screen
        await ChannelScreen.open(favoritesCategory, directMessageChannel.name);
        await ChannelScreen.introUnfavoriteAction.tap();
        await ChannelScreen.back();

        // * Verify direct message channel is not listed anymore under favorites category and is back under direct messages category
        await waitFor(ChannelListScreen.getChannelItemDisplayName(favoritesCategory, directMessageChannel.name)).not.toBeVisible().withTimeout(timeouts.TEN_SEC);
        await waitForElementToExist(ChannelListScreen.getChannelItemDisplayName(directMessagesCategory, directMessageChannel.name), timeouts.TWENTY_SEC);
    });
});
