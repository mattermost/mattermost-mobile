// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

/**
 * Test Cases Included:
 * - MM-T854: RN apps Channel can be created using 2 non-latin characters
 * - MM-T867: RN apps Copying channel header text
 * - MM-T865: RN apps Copying channel purpose text
 */

import {Channel, Setup} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    CreateOrEditChannelScreen,
    LoginScreen,
    HomeScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testUser: any;
    let testTeam: any;
    let channelWithMetadata: any;

    beforeAll(async () => {
        const {user, team} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testTeam = team;

        // Create a channel with header and purpose for copy tests
        const {channel: metadataChannel} = await Channel.apiCreateChannel(siteOneUrl, {
            teamId: testTeam.id,
            name: `channel-metadata-${getRandomId()}`,
            displayName: `Channel Metadata ${getRandomId()}`,
            type: 'O',
            header: 'This is test header',
            purpose: 'Test purpose for copying',
        });
        if (!metadataChannel?.id) {
            throw new Error('[beforeAll] Failed to create channel with metadata');
        }
        channelWithMetadata = metadataChannel;

        await wait(timeouts.THREE_SEC);
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channelWithMetadata.id);
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // Recovery anchor for every test: ensures the previous test's modal/stack state
        // is dismissed and we are back on the channel list before proceeding.
        // ChannelListScreen.toBeVisible() internally dismisses any open modals and pops
        // back navigation until the channel list is visible (see channel_list.ts).
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T854 - RN apps Channel can be created using 2 non-latin characters', async () => {
        await ChannelListScreen.toBeVisible();
        await waitFor(ChannelListScreen.headerPlusButton).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelListScreen.headerPlusButton.tap();
        await ChannelListScreen.createNewChannelItem.tap();

        await CreateOrEditChannelScreen.toBeVisible();

        await wait(timeouts.ONE_SEC);
        await CreateOrEditChannelScreen.toBeVisible();

        const nonLatinChannelName = 'ÁÜ';
        await CreateOrEditChannelScreen.displayNameInput.replaceText(nonLatinChannelName);
        await wait(timeouts.ONE_SEC);

        await CreateOrEditChannelScreen.createButton.tap();

        await wait(timeouts.TWO_SEC);

        await ChannelScreen.dismissScheduledPostTooltip();

        await ChannelScreen.toBeVisible();
        await expect(ChannelScreen.headerTitle).toHaveText(nonLatinChannelName);

        await ChannelScreen.back();
    });

    it('MM-T867 - RN apps Copying channel header text', async () => {
        // # Reload React Native to force a fresh WebSocket sync so the API-created
        // channelWithMetadata (added in beforeAll) is present in the sidebar. Without
        // this, the join event from beforeAll can fail to propagate by the time this
        // test runs, leaving waitForSidebarPublicChannelDisplayNameVisible to time out.
        await reloadApp();
        await ChannelListScreen.toBeVisible();

        // # Navigate to the channel with metadata
        await ChannelScreen.open(channelsCategory, channelWithMetadata.name);
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        // * Verify header is visible
        await expect(ChannelInfoScreen.extraHeader).toBeVisible();

        // # Test long-press and cancel flow
        await ChannelInfoScreen.cancelCopyChannelHeader();

        // * Verify we're still on channel info screen
        await expect(ChannelInfoScreen.channelInfoScreen).toBeVisible();

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T865 - RN apps Copying channel purpose text', async () => {
        // # Reload React Native for the same reason as MM-T867 — guarantees the sidebar
        // reflects the API-joined channel even if MM-T867 was skipped or failed.
        await reloadApp();
        await ChannelListScreen.toBeVisible();

        // # Navigate to the channel with metadata
        await ChannelScreen.open(channelsCategory, channelWithMetadata.name);
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);

        // * Verify purpose is visible
        await expect(ChannelInfoScreen.publicPrivateTitlePurpose).toBeVisible();

        // # Test long-press and cancel flow
        await ChannelInfoScreen.cancelCopyChannelPurpose();

        // * Verify we're still on channel info screen
        await expect(ChannelInfoScreen.channelInfoScreen).toBeVisible();

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
