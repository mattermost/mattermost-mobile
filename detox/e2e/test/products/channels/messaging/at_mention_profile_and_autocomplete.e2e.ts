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
import {Autocomplete} from '@support/ui/component';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    UserProfileScreen,
} from '@support/ui/screen';
import {timeouts, wait, waitForElementToExist} from '@support/utils';
import {by, element, expect, waitFor} from 'detox';

describe('Messaging - At-Mention', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;
    let testOtherUser: any;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        testUser = user;

        ({user: testOtherUser} = await User.apiCreateUser(siteOneUrl));
        if (!testOtherUser?.id) {
            throw new Error('[beforeAll] Failed to create testOtherUser');
        }
        await Team.apiAddUserToTeam(siteOneUrl, testOtherUser.id, testTeam.id);
        await Channel.apiAddUserToChannel(siteOneUrl, testOtherUser.id, testChannel.id);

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

    it('MM-T4874_3 - should be able to open user profile by tapping on at-mention', async () => {
        // # Open a channel screen, post a message with at-mention, and tap on at-mention
        const message = `@${testUser.username}`;
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);
        const mention = element(by.text(message).withAncestor(by.id(`channel.post_list.post.${post.id}`)));
        await waitFor(mention).toExist().withTimeout(timeouts.TEN_SEC);
        await mention.tap({x: 5, y: 10});
        await wait(timeouts.ONE_SEC);

        // * Verify on user profile screen
        await UserProfileScreen.toBeVisible();

        // The user profile bottom sheet can still be animating when its container reports visible,
        // so the avatar briefly fails a 75% visibility threshold.
        await waitFor(UserProfileScreen.getUserProfilePicture(testUser.id)).toExist().withTimeout(timeouts.TEN_SEC);
        await expect(UserProfileScreen.userDisplayName).toHaveText(`@${testUser.username}`);

        // # Go back to channel list screen
        await UserProfileScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T0171_1 - should be able to autocomplete at-mention for out-of-channel member', async () => {
        // # Create a user who is on the team but not in the channel
        const {user: outOfChannelUser} = await User.apiCreateUser(siteOneUrl);
        await Team.apiAddUserToTeam(siteOneUrl, outOfChannelUser.id, testTeam.id);

        // Fresh users can miss the first search until the server index catches up.
        await User.waitForUserInAutocomplete(siteOneUrl, {
            teamId: testTeam.id,
            channelId: testChannel.id,
            userId: outOfChannelUser.id,
            name: outOfChannelUser.username,
            timeoutMs: timeouts.HALF_MIN,
        });

        // # Open the channel and type "@" then the username.
        // Android replaceText writes the draft but does not move the cursor, so
        // AtMention reads value.substring(0, 0) and never opens the list.
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.postInput.tap();
        await wait(timeouts.ONE_SEC);
        await ChannelScreen.postInput.typeText('@');
        await Autocomplete.toBeVisible();
        await ChannelScreen.postInput.typeText(outOfChannelUser.username);

        // * Verify at-mention autocomplete contains the out-of-channel user suggestion.
        const {atMentionItem} = Autocomplete.getAtMentionItem(outOfChannelUser.id);
        await waitForElementToExist(atMentionItem, timeouts.HALF_MIN);

        // # Clear input and type "@" again to test DM post input scenario
        await ChannelScreen.postInput.clearText();
        await Autocomplete.toBeVisible(false);

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
