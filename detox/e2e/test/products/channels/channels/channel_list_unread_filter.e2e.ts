// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Channel, Post, Setup, Team, User} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Channels - Channel List Unread Filter', () => {
    const serverOneDisplayName = 'Server 1';
    const unreadsCategory = 'unreads';
    let recipient: any;
    let sender: any;
    let anchorChannel: any;
    let dmChannel: any;

    const loginAs = async (user: any) => {
        const {error} = await User.apiLogin(siteOneUrl, user);
        if (error) {
            throw new Error(`Failed to log in as ${user.id}: ${JSON.stringify(error)}`);
        }
    };

    const postAs = async (user: any, channelId: string) => {
        await loginAs(user);
        const {post, error} = await Post.apiCreatePost(siteOneUrl, {channelId, message: `Unread filter ${getRandomId()}`});
        if (error || !post?.id) {
            throw new Error(`Failed to post in ${channelId}: ${JSON.stringify(error)}`);
        }
    };

    const viewAs = async (user: any, channelId: string) => {
        await loginAs(user);
        const {error} = await Channel.apiViewChannel(siteOneUrl, user.id, channelId);
        if (error) {
            throw new Error(`Failed to view ${channelId}: ${JSON.stringify(error)}`);
        }
    };

    beforeAll(async () => {
        // # The recipient owns the team and channel; the sender joins both and opens a DM with the recipient
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        recipient = user;
        anchorChannel = channel;

        ({user: sender} = await User.apiCreateUser(siteOneUrl, {prefix: 'sender'}));
        if (!sender?.id) {
            throw new Error('[beforeAll] Failed to create sender');
        }
        const {error: teamError} = await Setup.retryTransient(() => Team.apiAddUserToTeam(siteOneUrl, sender.id, team.id), 'apiAddUserToTeam');
        if (teamError) {
            throw new Error(`[beforeAll] Failed to add sender to the team: ${JSON.stringify(teamError)}`);
        }
        const {error: channelError} = await Setup.retryTransient(() => Channel.apiAddUserToChannel(siteOneUrl, sender.id, anchorChannel.id), 'apiAddUserToChannel');
        if (channelError) {
            throw new Error(`[beforeAll] Failed to add sender to the channel: ${JSON.stringify(channelError)}`);
        }

        await loginAs(sender);
        ({channel: dmChannel} = await Channel.apiCreateDirectChannel(siteOneUrl, [sender.id, recipient.id]));
        if (!dmChannel?.id) {
            throw new Error('[beforeAll] Failed to create DM channel');
        }

        // # Start with nothing unread, so the filtered list is empty
        await viewAs(recipient, anchorChannel.id);
        await viewAs(recipient, dmChannel.id);

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(recipient);
    });

    beforeEach(async () => {
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-73213_1 - should keep a newly unread channel in view when it is sorted above the first row', async () => {
        // # Turn on the unread filter
        await ChannelListScreen.unreadFilterButton.tap();

        // * Verify the filtered list is empty
        await waitFor(ChannelListScreen.unreadsEmptyTitle).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Make the anchor channel unread, so it is the only row
        await postAs(sender, anchorChannel.id);
        const anchorRow = ChannelListScreen.getChannelItem(unreadsCategory, anchorChannel.name);
        await waitFor(anchorRow).toBeVisible().withTimeout(timeouts.HALF_MIN);

        // # Send a DM, which is a mention and so sorts above the anchor channel
        await postAs(sender, dmChannel.id);
        const dmRow = ChannelListScreen.getChannelItem(unreadsCategory, dmChannel.name);
        await waitFor(dmRow).toExist().withTimeout(timeouts.HALF_MIN);

        // * Verify the DM row is on screen, not scrolled out above the list
        await expect(dmRow).toBeVisible();

        // # Read the anchor channel elsewhere, so the DM is the only row left
        await viewAs(recipient, anchorChannel.id);
        await waitFor(anchorRow).not.toExist().withTimeout(timeouts.HALF_MIN);

        // * Verify the DM row is still on screen
        await expect(dmRow).toBeVisible();

        // # Turn the unread filter back off
        await ChannelListScreen.unreadFilterButton.tap();
    });
});
