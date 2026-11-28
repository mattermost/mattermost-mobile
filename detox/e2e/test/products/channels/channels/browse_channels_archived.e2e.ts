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
    System,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    BrowseChannelsScreen,
    ChannelDropdownMenuScreen,
    ChannelScreen,
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

// Several tests here call device.reloadReactNative(), which can take 30-90s on iOS CI.
jest.setTimeout(360000);

describe('Channels - Browse Channels', () => {
    const serverOneDisplayName = 'Server 1';
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        await System.apiCheckSystemHealth(siteOneUrl);

        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // Dismiss any lingering "Removed from channel" or "Archived channel"
        await Alert.dismissChannelRemoveOrArchiveAlert();

        // The scheduled-post tutorial tooltip is shown once per user and outlives the test
        // that triggered it, and its scrim swallows taps meant for anything underneath. Clear
        // it here too so one test's leftover cannot fail the next one on an unrelated element.
        await ChannelScreen.dismissScheduledPostTooltip();

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4729_5 - should be able to browse an archived channel', async () => {
        // Provisioning enables this server-wide, so assert it rather than set-and-restore it on a
        // server every shard shares. Missing flag means enabled, so accept 'true' or absent.
        const archivedChannelsConfigReady = await System.waitForClientConfigFlag(siteOneUrl, 'ExperimentalViewArchivedChannels', 'true', {
            maxAttempts: 10,
            acceptAbsentAsEnabled: true,
        });
        if (!archivedChannelsConfigReady) {
            throw new Error('ExperimentalViewArchivedChannels is explicitly false on the shared server — re-run Detox provisioning');
        }

        // Cold-start relaunch (newInstance: true) so app re-reads config via appEntry→determineAuthenticatedRoute.
        // User session persists in local DB, so we stay logged in without re-login.
        await device.launchApp({newInstance: true});
        await ChannelListScreen.toBeVisible();

        // # Create a channel, add the test user, then archive it
        const {channel: archivedChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, archivedChannel.id);
        await Channel.apiDeleteChannel(siteOneUrl, archivedChannel.id);
        await wait(timeouts.FOUR_SEC);

        // # Open browse channels screen and switch to archived channels view
        await BrowseChannelsScreen.open();

        // Bounded wait for observable outcome: the archived filter dropdown must appear, proving config propagated.
        // If config change didn't land on the client, dropdown won't render; fail with a clear message.
        await waitFor(BrowseChannelsScreen.channelDropdownTextPublic).toExist().withTimeout(timeouts.TEN_SEC);

        // Keep Detox sync enabled for archived filter tap — disableSynchronization
        await BrowseChannelsScreen.channelDropdownTextPublic.tap();
        await waitFor(ChannelDropdownMenuScreen.archivedChannelsItem).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelDropdownMenuScreen.archivedChannelsItem.tap();
        await wait(timeouts.TWO_SEC);

        // Filter by name — product now routes archived browse search through search_archived
        // (autocomplete omits deleted channels).
        await BrowseChannelsScreen.searchInput.replaceText(archivedChannel.name);
        await waitFor(BrowseChannelsScreen.getChannelItem(archivedChannel.name)).
            toExist().
            withTimeout(timeouts.TEN_SEC);

        await BrowseChannelsScreen.close();
    });

    it('MM-T4729_6 - should not be able to browse a joined public channel', async () => {
        // # Open browse channels screen and search for a joined public channel
        const {channel: joinedPublicChannel} = await Channel.apiCreateChannel(siteOneUrl, {type: 'O', teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, joinedPublicChannel.id);
        await device.launchApp({newInstance: true});
        await ChannelListScreen.toBeVisible();
        await BrowseChannelsScreen.open();
        await BrowseChannelsScreen.searchInput.replaceText(joinedPublicChannel.name);

        // * Verify empty search state for browse channels
        await waitFor(element(by.text(`No matches found for \u201C${joinedPublicChannel.name}\u201D`))).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen
        await BrowseChannelsScreen.close();
    });
});
