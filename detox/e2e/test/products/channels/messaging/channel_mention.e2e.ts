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
    ServerScreen,
} from '@support/ui/screen';

describe('Messaging - Channel Mention', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        testUser = user;

        // # Fresh app instance — CI shard-11 trace shows LoginScreen.login retryWithReload
        // burning the full 240s hook when reusing a polluted session from prior describes.
        await device.launchApp({newInstance: true});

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

    it('MM-T4875_1 - should post channel mention as channel display name', async () => {
        // # Open a channel screen and post a channel name mention
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {channel: targetChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, targetChannel.id);
        const channelNameMention = `~${targetChannel.name}`;

        // * Verify post shows channel display name mention
        const channelDisplayNameMention = `~${targetChannel.display_name}`;
        const {post} = await ChannelScreen.postMessageAndVerify(channelNameMention, testChannel.id, siteOneUrl);
        await ChannelScreen.hasPostMessage(post.id, channelDisplayNameMention);

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
