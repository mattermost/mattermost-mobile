// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    CreateOrEditChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {expect} from 'detox';

describe('Channel Settings - Copy Tests', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    beforeAll(async () => {
        const {user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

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

    it('MM-T838_1 - should create a channel with 2 non-latin characters in the display name', async () => {
        // # Open the create channel screen
        await ChannelListScreen.headerPlusButton.tap();
        await ChannelListScreen.createNewChannelItem.tap();
        await CreateOrEditChannelScreen.toBeVisible();

        // # Enter a display name containing 2 non-latin characters
        const nonLatinDisplayName = 'ÁÜ';
        await CreateOrEditChannelScreen.displayNameInput.replaceText(nonLatinDisplayName);
        await wait(timeouts.ONE_SEC);

        // # Tap the create button
        await CreateOrEditChannelScreen.createButton.tap();
        await wait(timeouts.TWO_SEC);

        // Handle optional scheduled post tooltip if present
        try {
            await ChannelScreen.scheduledPostTooltipCloseButton.tap();
        } catch {
            // tooltip not present — proceed
        }

        // * Verify channel was created and we're now in the channel
        await ChannelScreen.toBeVisible();
        await expect(ChannelScreen.headerTitle).toHaveText(nonLatinDisplayName);

        // # Navigate back to channel list
        await ChannelScreen.back();
        await ChannelListScreen.toBeVisible();
    });
});
