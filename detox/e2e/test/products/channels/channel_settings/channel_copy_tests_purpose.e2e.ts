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
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {expect} from 'detox';

describe('Channel Settings - Copy Tests', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testUser: any;
    let testTeam: any;

    beforeAll(async () => {
        const {user, team} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testTeam = team;

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T868_1 - should show Copy option when long-pressing channel purpose text', async () => {
        const purposeText = `Purpose text for copying ${getRandomId()}`;
        const {channel: channelWithPurpose} = await Channel.apiCreateChannel(siteOneUrl, {
            teamId: testTeam.id,
            type: 'O',
            channel: {
                team_id: testTeam.id,
                name: `purpose-channel-${getRandomId()}`,
                display_name: `Purpose Channel ${getRandomId()}`,
                type: 'O',
                purpose: purposeText,
                header: '',
            },
        });
        if (!channelWithPurpose?.id) {
            throw new Error('[MM-T868_1] Failed to create channel with purpose');
        }
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channelWithPurpose.id);

        // # Navigate to the channel with a purpose
        await ChannelScreen.open(channelsCategory, channelWithPurpose.name);
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        // * Verify purpose text is visible
        await expect(ChannelInfoScreen.publicPrivateTitlePurpose).toBeVisible();

        // # Long-press the purpose text to open the copy bottom sheet, verify Copy option,
        // and tap Copy — uses ChannelInfoScreen.copyChannelPurpose helper which handles
        // the long-press, waitFor on the bottom sheet, and taps the copy action.
        await ChannelInfoScreen.copyChannelPurpose();

        // * Verify bottom sheet is dismissed and we're still on channel info screen
        await wait(timeouts.ONE_SEC);
        await expect(ChannelInfoScreen.channelInfoScreen).toBeVisible();

        // # Close channel info and go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
        await ChannelListScreen.toBeVisible();
    });
});
