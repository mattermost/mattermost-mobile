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
    ChannelSettingsScreen,
    LoginScreen,
    ServerScreen,
    HomeScreen,
} from '@support/ui/screen';
import {getRandomId, isAndroid, timeouts, wait, waitForElementToNotExist} from '@support/utils';
import {waitFor} from 'detox';

describe('Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testUser: any;
    let testTeam: any;
    let archiveChannel: any;

    beforeAll(async () => {
        const {user, team} = await Setup.apiInit(siteOneUrl);
        testUser = user;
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

    it('MM-T3197 - RN apps Archive public or private channel', async () => {
        // # Navigate to the archive channel
        await ChannelScreen.open(channelsCategory, archiveChannel.name);
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        // # Open channel settings to access archive option
        await ChannelInfoScreen.openChannelSettings();
        await ChannelSettingsScreen.toBeVisible();

        // # Archive the channel
        await ChannelSettingsScreen.archivePublicChannel({confirm: true});

        // # Channel settings closes but channel info modal remains; dismiss it
        // to reach the channel screen where the archived close-channel button renders.
        await ChannelInfoScreen.close();

        await waitFor(ChannelScreen.postDraftArchivedCloseChannelButton).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Navigate back from the archived channel to the channel list
        await ChannelScreen.back();

        // * Verify we're back at channel list
        await ChannelListScreen.toBeVisible();

        // * Verify archived channel is not visible in the list
        const archivedChannelItem = ChannelListScreen.getChannelItemDisplayName(channelsCategory, archiveChannel.name);
        if (isAndroid()) {
            await waitForElementToNotExist(archivedChannelItem, timeouts.HALF_MIN);
        } else {
            await waitFor(archivedChannelItem).not.toBeVisible().withTimeout(timeouts.TEN_SEC);
        }
    });
});
