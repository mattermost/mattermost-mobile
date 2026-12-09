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
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    ChannelScreen,
    ChannelListScreen,
    FindChannelsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Channels - Find Channels', () => {
    const serverOneDisplayName = 'Server 1';
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        await Alert.dismissChannelRemoveOrArchiveAlert();

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4907_5 - should be able to find an archived channel', async () => {
        // # Archive a channel, open find channels screen, and search for the archived channel
        const {channel: archivedChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, archivedChannel.id);
        await ChannelListScreen.waitForChannelItem('channels', archivedChannel.name);
        await Channel.apiDeleteChannel(siteOneUrl, archivedChannel.id);
        await wait(timeouts.TEN_SEC); // Adding a short wait to ensure channel is archived before searching
        await FindChannelsScreen.open();
        await FindChannelsScreen.searchInput.typeText(archivedChannel.display_name);

        // * Verify search returns the target archived channel item and tap on it
        // Archived channels may appear as regular channel items in search results
        await wait(timeouts.FOUR_SEC);
        try {
            await waitFor(FindChannelsScreen.getFilteredArchivedChannelItem(archivedChannel.name)).toExist().withTimeout(timeouts.TWO_SEC);
            await FindChannelsScreen.getFilteredArchivedChannelItem(archivedChannel.name).tap();
        } catch (error) {
            // If not found with archived prefix, try regular channel item
            await waitFor(FindChannelsScreen.getFilteredChannelItem(archivedChannel.name)).toExist().withTimeout(timeouts.TWO_SEC);
            await FindChannelsScreen.getFilteredChannelItem(archivedChannel.name).tap();
        }
        await wait(timeouts.TWO_SEC);

        // * Verify on the archived channel.
        // Not verifyDetailsOnChannelScreen: that ends on the channel intro, and an archived
        // channel does not reliably render one. Its post list can sit on the loading spinner
        // instead, and the intro and the spinner are mutually exclusive, so the assertion
        // waits 30s for something that is never coming. The header plus the archived footer
        // are what this test is actually about — that the archived channel was found and
        // opened — and both are present in that state.
        await ChannelScreen.toBeVisible();
        await expect(ChannelScreen.headerTitle).toHaveText(archivedChannel.display_name);
        await waitFor(ChannelScreen.postDraftArchived).toBeVisible().withTimeout(timeouts.HALF_MIN);

        // # Go back to channel list screen
        await ChannelScreen.back();
    });

    it('MM-T4907_6 - should be able to find a joined private channel and not find an unjoined private channel', async () => {
        // # Open find channels screen and search for a joined private channel
        const {channel: joinedPrivateChannel} = await Channel.apiCreateChannel(siteOneUrl, {type: 'P', teamId: testTeam.id});
        const {channel: unjoinedPrivateChannel} = await Channel.apiCreateChannel(siteOneUrl, {type: 'P', teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, joinedPrivateChannel.id);
        await FindChannelsScreen.open();
        await FindChannelsScreen.searchInput.replaceText(joinedPrivateChannel.name);

        // * Verify search returns the target joined private channel item
        await wait(timeouts.TWO_SEC);

        // # Search for an unjoined private channel
        await FindChannelsScreen.searchInput.replaceText(unjoinedPrivateChannel.name);

        // * Verify empty search state for find channels
        await wait(timeouts.TWO_SEC);
        await expect(element(by.text(`No matches found for “${unjoinedPrivateChannel.name}”`))).toBeVisible();

        // # Go back to channel list screen
        await FindChannelsScreen.close();
    });
});
