// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Channel, Setup} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    ChannelListScreen,
    ChannelInfoScreen,
    HomeScreen,
    LoginScreen,
    ManageChannelMembersScreen,
    ServerScreen,
    closeArchivedChannel,
    openArchivedChannel,
    postArchivedChannelSentinel,
} from '@support/ui/screen';
import {isAndroid, timeouts, wait, waitForElementToBeVisible, waitForElementToExist} from '@support/utils';
import {expect} from 'detox';

// Android skipped: Detox/Fabric incompatibility with text input on archived channels.
describe('Channels - Archived Channel Interactions', () => {
    const serverOneDisplayName = 'Server 1';
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        // # Ensure archived channels are visible in browse channels
        await assertServerBaseline(siteOneUrl, ['TeamSettings.ExperimentalViewArchivedChannels']);
        await wait(timeouts.ONE_SEC);

        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await ChannelListScreen.toBeVisible();
    });

    beforeEach(async () => {
        // # Dismiss any lingering Remove/Archive alerts from prior tests' WebSocket events.
        await Alert.dismissChannelRemoveOrArchiveAlert();

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T1671_1 - should be able to view members in an archived channel', async () => {
        // # Create a public channel, add user, post a sentinel message, then archive.
        const {channel: archivedChannel} = await Channel.apiCreateChannel(
            siteOneUrl,
            {type: 'O', teamId: testTeam.id},
        );
        await Channel.apiAddUserToChannel(
            siteOneUrl,
            testUser.id,
            archivedChannel.id,
        );
        await ChannelListScreen.waitForChannelItem('channels', archivedChannel.name);
        const {sentinel, postId} = await postArchivedChannelSentinel(archivedChannel.id);
        await Channel.apiDeleteChannel(siteOneUrl, archivedChannel.id);
        await wait(timeouts.FOUR_SEC);

        // # Open the archived channel via the platform-appropriate path.
        await openArchivedChannel(archivedChannel.name, sentinel, postId);

        // # Open channel info
        await ChannelInfoScreen.open();

        // * Verify the Members section option is visible in channel info
        await waitForElementToExist(ChannelInfoScreen.membersOption, timeouts.TEN_SEC);
        await expect(ChannelInfoScreen.membersOption).toBeVisible();

        // # Go back to channel list screen
        await ChannelInfoScreen.close();
        await closeArchivedChannel();
        await ChannelListScreen.toBeVisible();
    });

    it('MM-T1719_1 - should not be able to remove members from an archived channel', async () => {
        // iOS uses the search/permalink fallback path (MM-T1679_1 path) because
        // tapping an archived channel in Browse Channels does not reliably navigate
        // on iOS in CI. See openArchivedChannel().

        // # Create a public channel, add user, post a sentinel message, then archive.
        const {channel: archivedChannel} = await Channel.apiCreateChannel(
            siteOneUrl,
            {type: 'O', teamId: testTeam.id},
        );
        await Channel.apiAddUserToChannel(
            siteOneUrl,
            testUser.id,
            archivedChannel.id,
        );
        await ChannelListScreen.waitForChannelItem('channels', archivedChannel.name);
        const {sentinel, postId} = await postArchivedChannelSentinel(archivedChannel.id);
        await Channel.apiDeleteChannel(siteOneUrl, archivedChannel.id);
        await wait(timeouts.FOUR_SEC);

        // # Open the archived channel via the platform-appropriate path.
        await openArchivedChannel(archivedChannel.name, sentinel, postId);

        // # Open channel info
        await ChannelInfoScreen.open();

        // # Tap Members — Android: tutorial Dialog blocks Espresso from finding the screen behind it.
        await waitForElementToExist(ChannelInfoScreen.membersOption, timeouts.TEN_SEC);
        await ChannelInfoScreen.membersOption.tap();

        // # Dismiss the long-press tutorial on BOTH platforms — its Modal overlay consumes
        // touches across the whole screen and blocks back-nav/swipe-pop.
        if (isAndroid()) {
            try {
                await waitForElementToBeVisible(
                    element(by.text("Long-press on an item to view a user's profile")),
                    timeouts.TEN_SEC,
                );
            } catch {
                // Tutorial already dismissed
            }
        }
        await ManageChannelMembersScreen.closeTutorial();
        await ManageChannelMembersScreen.toBeVisible();

        // * Verify the Manage button is not rendered — members of an archived channel cannot be managed,
        // so manage mode and its remove controls are not offered.
        await expect(ManageChannelMembersScreen.manageButton).not.toExist();
        await expect(ManageChannelMembersScreen.removeButton).not.toExist();

        // # Go back — Android pressBack() is more reliable when back button is occluded post-tutorial.
        if (isAndroid()) {
            await device.pressBack();
        } else {
            await ManageChannelMembersScreen.close();
        }
        await ChannelInfoScreen.close();
        await closeArchivedChannel();
        await ChannelListScreen.toBeVisible();
    });
});
