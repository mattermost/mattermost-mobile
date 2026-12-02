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
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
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
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T3189 - RN apps Display channel list', async () => {
        await expect(ChannelListScreen.channelListScreen).toBeVisible();
        await wait(timeouts.ONE_SEC);
    });

    it('MM-T3190 - RN apps Display Channel Info', async () => {
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.toBeVisible();

        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);
        await expect(ChannelInfoScreen.channelInfoScreen).toBeVisible();
        await wait(timeouts.ONE_SEC);
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
