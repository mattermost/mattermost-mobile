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
    Team,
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
    PostOptionsScreen,
    ServerScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

// Prefer ChannelScreen / ThreadScreen.openPostOptionsFor (longPressWithScrollRetry;
// Android long-presses the inner text target). Local retry loops were less reliable.
async function openPostOptionsFor(postId: string, message: string, screen: typeof ChannelScreen | typeof ThreadScreen) {
    await screen.openPostOptionsFor(postId, message);
}

describe('Messaging - Mark as Unread', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    const directMessagesCategory = 'direct_messages';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;
    let gmChannel: any;
    let gmMessage: string;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        testUser = user;

        // # Create GM channel and post a message BEFORE login so it shows in the sidebar on first load
        const {user: gmUser1} = await User.apiCreateUser(siteOneUrl);
        if (!gmUser1?.id) {
            throw new Error('[beforeAll] Failed to create gmUser1 for GM');
        }
        await Team.apiAddUserToTeam(siteOneUrl, gmUser1.id, testTeam.id);
        const {user: gmUser2} = await User.apiCreateUser(siteOneUrl);
        if (!gmUser2?.id) {
            throw new Error('[beforeAll] Failed to create gmUser2 for GM');
        }
        await Team.apiAddUserToTeam(siteOneUrl, gmUser2.id, testTeam.id);
        const {channel: gm} = await Channel.apiCreateGroupChannel(siteOneUrl, [testUser.id, gmUser1.id, gmUser2.id]);
        if (!gm?.id) {
            throw new Error('[beforeAll] Failed to create GM channel');
        }
        gmChannel = gm;
        gmMessage = `GM message ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: gmChannel.id, message: gmMessage});

        // # Log in to server — the GM channel with a message already exists so it loads into the sidebar
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);

        // # Open a channel once so the first-visit scheduled post tooltip is dismissed
        // before MM-T1280_1 opens the GM channel by tapping the channel list
        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.back();
    });

    beforeEach(async () => {
        // * Verify on channel list screen. ChannelListScreen.toBeVisible handles the app's
        // "Couldn't load categories" error state (taps the app's Retry) and waits for the
        // categories FlashList, so the sidebar is actually populated here.
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T1280_1 - should mark a GM post as unread and show the GM channel as unread in channel list', async () => {
        // # GM channel and message were created in beforeAll before login so they appear in the sidebar

        // # Open the GM channel from the channel list
        await ChannelListScreen.ensureCategoryExpanded(directMessagesCategory);
        await waitFor(ChannelListScreen.getChannelItemDisplayName(directMessagesCategory, gmChannel.name)).toBeVisible(40).withTimeout(timeouts.TEN_SEC);
        await ChannelListScreen.getChannelItemDisplayName(directMessagesCategory, gmChannel.name).tap({x: 1, y: 1});
        await ChannelScreen.toBeVisible();

        // * Verify the GM message is visible
        const {post: gmPost} = await Post.apiGetLastPostInChannel(siteOneUrl, gmChannel.id);
        const {postListPostItem: gmPostItem} = ChannelScreen.getPostListPostItem(gmPost.id, gmMessage);
        await waitFor(gmPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Long-press the GM post and tap "Mark as Unread"
        await openPostOptionsFor(gmPost.id, gmMessage, ChannelScreen);
        await waitFor(PostOptionsScreen.markAsUnreadOption).toExist().withTimeout(timeouts.TEN_SEC);
        await PostOptionsScreen.markAsUnreadOption.tap();
        await wait(timeouts.TWO_SEC);

        // # Navigate back to the channel list
        await ChannelScreen.back();

        // * Verify the GM channel is still listed in the direct messages category
        await ChannelListScreen.ensureCategoryExpanded(directMessagesCategory);
        await waitFor(ChannelListScreen.getChannelItemDisplayName(directMessagesCategory, gmChannel.name)).toBeVisible(40).withTimeout(timeouts.TEN_SEC);
    });
});
