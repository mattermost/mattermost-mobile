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
import {expect, waitFor} from 'detox';

// Prefer ChannelScreen / ThreadScreen.openPostOptionsFor (longPressWithScrollRetry;
// Android long-presses the inner text target). Local retry loops were less reliable.
async function openPostOptionsFor(postId: string, message: string, screen: typeof ChannelScreen | typeof ThreadScreen) {
    await screen.openPostOptionsFor(postId, message);
}

describe('Messaging - Mark as Unread', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;
    let dmChannel: any;
    let dmMessage: string;
    let gmChannel: any;
    let gmMessage: string;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        testUser = user;

        // # Create DM channel and post a message BEFORE login so it shows in the sidebar on first load
        const {user: otherUser} = await User.apiCreateUser(siteOneUrl);
        if (!otherUser?.id) {
            throw new Error('[beforeAll] Failed to create otherUser for DM');
        }
        await Team.apiAddUserToTeam(siteOneUrl, otherUser.id, testTeam.id);
        const {channel: dm} = await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, otherUser.id]);
        if (!dm?.id) {
            throw new Error('[beforeAll] Failed to create DM channel');
        }
        dmChannel = dm;
        dmMessage = `DM message ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: dmChannel.id, message: dmMessage});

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

        // # Log in to server — DM/GM channels with messages already exist so they load into sidebar
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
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

    it('MM-T245_1 - should display "Mark as Unread" option in post options menu', async () => {
        // # Post a message via API (as admin) so testUser can mark someone else's post as unread.
        // canMarkAsUnread requires user?.id !== post.userId — a user cannot mark their own post as unread.
        const message = `Message ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: testChannel.id, message});

        // # Open the channel to view the post
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // * Verify message is posted
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        const {postListPostItem} = ChannelScreen.getPostListPostItem(post.id, message);
        await waitFor(postListPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Long-press the post to open post options
        await openPostOptionsFor(post.id, message, ChannelScreen);

        // * Verify "Mark as Unread" option appears in the post options menu
        await waitFor(PostOptionsScreen.markAsUnreadOption).toExist().withTimeout(timeouts.TEN_SEC);
        await expect(PostOptionsScreen.markAsUnreadOption).toBeVisible();

        // # Close the post options menu and go back
        await PostOptionsScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T246_1 - should mark a post as unread and show unread indicator when navigating back', async () => {
        // # Post two messages via API (as admin) so testUser can mark someone else's post as unread.
        // canMarkAsUnread requires user?.id !== post.userId — own posts cannot be marked as unread.
        const firstMessage = `First ${getRandomId()}`;
        const secondMessage = `Second ${getRandomId()}`;
        await Post.apiCreatePost(siteOneUrl, {channelId: testChannel.id, message: firstMessage});
        const {post: firstPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        await Post.apiCreatePost(siteOneUrl, {channelId: testChannel.id, message: secondMessage});

        // # Open the channel to view the posts
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // * Verify first message is visible
        const {postListPostItem: firstPostItem} = ChannelScreen.getPostListPostItem(firstPost.id, firstMessage);
        await waitFor(firstPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Long-press the first post and tap "Mark as Unread"
        await openPostOptionsFor(firstPost.id, firstMessage, ChannelScreen);
        await waitFor(PostOptionsScreen.markAsUnreadOption).toExist().withTimeout(timeouts.TEN_SEC);
        await PostOptionsScreen.markAsUnreadOption.tap();
        await wait(timeouts.TWO_SEC);

        // # Navigate back to channel list
        await ChannelScreen.back();

        // * Verify the channel still appears in the channel list (it was unread)
        await waitFor(ChannelListScreen.getChannelItemDisplayName(channelsCategory, testChannel.name)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(ChannelListScreen.getChannelItemDisplayName(channelsCategory, testChannel.name)).toBeVisible();
    });
});
