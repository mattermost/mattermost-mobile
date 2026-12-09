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
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId} from '@support/utils';
import {expect} from 'detox';

describe('Calls - DM Call Button', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;
    let dmChannel: any;
    let gmChannel: any;

    beforeAll(async () => {
        await Setup.ensureCallsPlugin(siteOneUrl);

        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        testUser = user;

        // # Create DM channel and post a message BEFORE login so it shows in the sidebar on first load
        const {user: dmUser} = await User.apiCreateUser(siteOneUrl);
        if (!dmUser?.id) {
            throw new Error('[beforeAll] Failed to create dmUser for DM');
        }
        await Team.apiAddUserToTeam(siteOneUrl, dmUser.id, testTeam.id);
        const {channel: dm} = await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, dmUser.id]);
        if (!dm?.id) {
            throw new Error('[beforeAll] Failed to create DM channel');
        }
        dmChannel = dm;
        await Post.apiCreatePost(siteOneUrl, {channelId: dmChannel.id, message: `DM message ${getRandomId()}`});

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
        await Post.apiCreatePost(siteOneUrl, {channelId: gmChannel.id, message: `GM message ${getRandomId()}`});

        // # Log in to server — DM/GM channels with messages already exist so they load into sidebar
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

    it('MM-70370_3 - should not display the call button in the header of a public channel', async () => {
        // # Open a public channel screen
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // * Verify the call button is not displayed in the channel header
        await expect(ChannelScreen.quickCallButton).not.toExist();

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
