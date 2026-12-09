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
    Team,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Autocomplete} from '@support/ui/component';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {expect} from 'detox';

describe('Autocomplete - Channel Mention', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testOtherChannel: any;
    let testTeam: any;
    let otherChannelMentionAutocomplete: any;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        ({channel: testOtherChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id}));
        if (!testOtherChannel?.id) {
            throw new Error('[beforeAll] Failed to create testOtherChannel');
        }
        await Channel.apiAddUserToChannel(siteOneUrl, user.id, testOtherChannel.id);
        ({channelMentionItem: otherChannelMentionAutocomplete} = Autocomplete.getChannelMentionItem(testOtherChannel.name));

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();

        // # Open a channel screen
        await ChannelScreen.open(channelsCategory, testChannel.name);
    });

    beforeEach(async () => {
        // # Clear post input
        await ChannelScreen.postInput.clearText();

        // * Verify autocomplete is not displayed
        await Autocomplete.toBeVisible(false);
    });

    afterAll(async () => {
        // Resilient cleanup: each step is best-effort with its own short timeout.
        // If both fail, force a clean simulator state via launchApp so the next
        // spec on this shard starts fresh instead of inheriting a wedged UI.
        try {
            await Promise.race([
                ChannelScreen.back(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('back() timed out')), 15000)),
            ]);
        } catch {
            // continue to logout — back() failing is not a reason to skip cleanup
        }
        try {
            await Promise.race([
                HomeScreen.logout(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('logout() timed out')), 30000)),
            ]);
        } catch {
            // Defensive: if logout wedged, relaunch to reset state for next spec.
            try {
                await device.launchApp({newInstance: true});
            } catch {
                // last-ditch — give up and let the next spec's beforeAll handle it
            }
        }
    });

    it('MM-T4879_8 - should be able to autocomplete archived channel', async () => {
        // # Archive another team channel and type "~" to activate autocomplete
        await Channel.apiDeleteChannel(siteOneUrl, testOtherChannel.id);
        await ChannelScreen.postInput.typeText('~');
        await Autocomplete.toBeVisible();

        // * Verify channel mention list is displayed
        await expect(Autocomplete.sectionChannelMentionList).toExist();

        // # Type in channel name of archived channel
        await ChannelScreen.postInput.typeText(testOtherChannel.name);

        // * Verify channel mention autocomplete contains associated channel suggestion
        await expect(otherChannelMentionAutocomplete).toExist();

        // # Unarchive channel, clear post input, and type "~" to activate autocomplete
        await Channel.apiRestoreChannel(siteOneUrl, testOtherChannel.id);
        await ChannelScreen.postInput.clearText();
        await Autocomplete.toBeVisible(false);
        await ChannelScreen.postInput.typeText('~');
        await Autocomplete.toBeVisible();

        // * Verify channel mention list is displayed
        await expect(Autocomplete.sectionChannelMentionList).toExist();

        // # Type in channel name of unarchived channel
        await ChannelScreen.postInput.typeText(testOtherChannel.name);

        // * Verify channel mention autocomplete contains associated channel suggestion
        await expect(otherChannelMentionAutocomplete).toExist();
    });

    it('MM-T4879_9 - should not be able to autocomplete out of team channel', async () => {
        // # Type "~" in the post input to activate channel mention autocomplete
        const {team: otherTeam} = await Team.apiCreateTeam(siteOneUrl);
        const {channel: outOfTeamChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: otherTeam.id});
        await ChannelScreen.postInput.typeText('~');
        await Autocomplete.toBeVisible();

        // * Verify channel mention list is displayed
        await expect(Autocomplete.sectionChannelMentionList).toExist();

        // # Type in channel name of out of team channel
        await ChannelScreen.postInput.typeText(outOfTeamChannel.name);

        // * Verify channel mention autocomplete does not contain associated channel suggestion
        const {channelMentionItem: outOfTeamChannelChannelMentionAutocomplete} = Autocomplete.getChannelMentionItem(outOfTeamChannel.name);
        await expect(outOfTeamChannelChannelMentionAutocomplete).not.toExist();
    });

    it('MM-T4879_10 - should include current channel in autocomplete', async () => {
        // # Type "~" in the post input to activate channel mention autocomplete
        await ChannelScreen.postInput.typeText('~');
        await Autocomplete.toBeVisible();

        // * Verify channel mention list is displayed
        await expect(Autocomplete.sectionChannelMentionList).toExist();

        // # Type in channel name of current channel
        await ChannelScreen.postInput.typeText(testChannel.name);

        // * Verify channel mention autocomplete contains current channel
        const {channelMentionItemChannelDisplayName} = Autocomplete.getChannelMentionItem(testChannel.name);
        await expect(channelMentionItemChannelDisplayName).toExist();
    });
});
