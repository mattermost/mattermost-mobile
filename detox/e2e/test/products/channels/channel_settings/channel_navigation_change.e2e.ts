// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Channel, Setup} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    FindChannelsScreen,
    LoginScreen,
    ServerScreen,
    HomeScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {expect} from 'detox';

describe('Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testUser: any;
    let testTeam: any;
    let testChannel: any;
    let archiveChannel: any;

    beforeAll(async () => {
        const {user, channel, team} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testChannel = channel;
        testTeam = team;

        // Create a separate channel for archiving test
        const {channel: archiveCh} = await Channel.apiCreateChannel(siteOneUrl, {
            teamId: testTeam.id,
            name: `archive-test-${getRandomId()}`,
            displayName: `Archive Test ${getRandomId()}`,
            type: 'O',
        });
        if (!archiveCh?.id) {
            throw new Error('[beforeAll] Failed to create archive test channel');
        }
        archiveChannel = archiveCh;

        await wait(timeouts.THREE_SEC);
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, archiveChannel.id);
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);

        // MM-T3191 relies on a settled channel list and on the first-visit
        // scheduled post tooltip being dismissed by an earlier channel open
        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.back();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T3191 - RN apps Change channel', async () => {

        await FindChannelsScreen.open();
        await wait(timeouts.ONE_SEC);

        const searchTerm = testChannel.name.substring(0, 3);
        await FindChannelsScreen.searchInput.typeText(searchTerm);
        await wait(timeouts.TWO_SEC);

        await expect(FindChannelsScreen.getFilteredChannelItem(testChannel.name)).toBeVisible();
        await FindChannelsScreen.getFilteredChannelItem(testChannel.name).tap();
        await wait(timeouts.ONE_SEC);

        await ChannelScreen.toBeVisible();
        await expect(ChannelScreen.headerTitle).toHaveText(testChannel.display_name);
        await ChannelScreen.back();
    });
});
