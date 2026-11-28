// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    ChannelBookmark,
    Channel,
    Setup,
    Team,
    User,
} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    ChannelBookmarkScreen,
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {reloadApp, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Channels - Channel Bookmarks Permissions', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testTeam: any;
    let testUser: any;
    let regularUser: any;
    let channelT5615: any;

    const createChannel = async () => {
        const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
            type: 'O',
            teamId: testTeam.id,
        });
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
        return channel;
    };

    // This file creates only 2 channels, so they always fit on screen without scrolling.
    // Wait for the channel item to be visible, then tap — no scroll container needed.
    const openChannel = async (channel: any) => {
        const displayNameEl = ChannelListScreen.getChannelItemDisplayName(channelsCategory, channel.name);
        await waitFor(displayNameEl).
            toBeVisible().
            withTimeout(timeouts.TEN_SEC);
        await displayNameEl.tap();
        await ChannelScreen.dismissScheduledPostTooltip();
        return ChannelScreen.toBeVisible();
    };

    beforeAll(async () => {
        // Members stay in an archived channel. The client only pops to the
        // channel list when ExperimentalViewArchivedChannels is false.
        await assertServerBaseline(siteOneUrl, ['TeamSettings.ExperimentalViewArchivedChannels']);
        await wait(timeouts.ONE_SEC);

        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // Bookmarks arrive enabled from the provisioned server. Create regular user for MM-T5615_1.
        const {user: rUser} = await User.apiCreateUser(siteOneUrl);
        if (!rUser?.id) {
            throw new Error('[beforeAll] Failed to create regularUser');
        }
        regularUser = rUser;

        // Checked: an unchecked add that timed out (96a33da) left the user teamless, and every retry then saw "No teams are available to join".
        const {error: teamError} = await Setup.retryTransient(() => Team.apiAddUserToTeam(siteOneUrl, regularUser.id, testTeam.id), 'apiAddUserToTeam');
        if (teamError) {
            throw new Error(`[beforeAll] Failed to add regularUser to the team: ${JSON.stringify(teamError)}`);
        }

        // ── Create all test channels ──────────────────────────────────────────
        channelT5615 = await createChannel();

        const {error: channelError} = await Setup.retryTransient(() => Channel.apiAddUserToChannel(siteOneUrl, regularUser.id, channelT5615.id), 'apiAddUserToChannel');
        if (channelError) {
            throw new Error(`[beforeAll] Failed to add regularUser to the channel: ${JSON.stringify(channelError)}`);
        }

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await ChannelListScreen.toBeVisible();
    });

    beforeEach(async () => {
        await Alert.dismissChannelRemoveOrArchiveAlert();
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T5615_1 - users without manage permissions should not see add bookmark option but can edit and delete existing bookmarks', async () => {
        // # Log out the admin user and log in as the regular channel member
        await HomeScreen.logout();
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(regularUser);

        // Create while the regular user's WebSocket is connected. Creating this in
        // beforeAll lost the event when logout destroyed the first user's database.
        const {bookmark, error} = await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5615.id, 'Permission Test Bookmark', 'https://mattermost.com',
        );
        if (error || !bookmark?.id) {
            throw new Error(`[MM-T5615_1] Failed to create permission bookmark: ${JSON.stringify(error)}`);
        }
        await wait(timeouts.TWO_SEC);

        // # Navigate to the channel
        await ChannelListScreen.toBeVisible();
        await openChannel(channelT5615);

        // # Open channel info
        await ChannelInfoScreen.open();

        // * Verify the bookmark is visible in channel_info — scope to avoid matching
        // channel_header.bookmarks.list (mounted behind the modal on iOS).
        const permissionBookmarkEl = element(
            by.text('Permission Test Bookmark').
                withAncestor(by.id(ChannelInfoScreen.testID.bookmarksList)),
        );
        await expect(permissionBookmarkEl).toBeVisible();

        // * Verify "Add a bookmark" option is NOT visible for non-admin user
        await expect(element(by.text('Add a bookmark'))).not.toBeVisible();

        // # Long press on the bookmark to check available options
        await permissionBookmarkEl.longPress(timeouts.FOUR_SEC);
        await wait(timeouts.ONE_SEC);

        // * Verify Edit and Delete options ARE visible.
        await expect(ChannelBookmarkScreen.editOption).toBeVisible();
        await expect(ChannelBookmarkScreen.deleteOption).toBeVisible();

        // # Dismiss the bottom sheet by tapping Edit and closing the edit form — more reliable
        // than tapping outside, since the sheet overlaps the bookmark chip on iOS.
        await ChannelBookmarkScreen.editOption.tap();
        await ChannelBookmarkScreen.toBeVisible(); // wait for edit modal to appear before closing
        await ChannelBookmarkScreen.closeEditButton.tap();
        await wait(timeouts.ONE_SEC);

        // # Close channel info and go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();

        // # Log out the regular user and log back in as the original test user. Reload after
        // re-login: logout destroys the server DB and bookmarks are not re-fetched otherwise.
        await HomeScreen.logout();
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await reloadApp();
        await ChannelListScreen.toBeVisible();
    });
});
