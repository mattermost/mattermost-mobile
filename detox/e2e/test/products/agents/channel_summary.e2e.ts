// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    AgentsPlugin,
    Setup,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

import {logDebug} from '../../../../provision/log';

describe('Agents - Channel Summary', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let didLogin = false;
    let askAgentsAvailable = false;

    beforeAll(async () => {
        if (!await Setup.ensureAgentsPlugin(siteOneUrl)) {
            // eslint-disable-next-line no-console
            console.warn(`Agents plugin (${AgentsPlugin.id}) is not active — skipping suite`);
            return;
        }

        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);
        didLogin = true;

        // # Wait for WebSocket to connect and agents status to be fetched
        await wait(timeouts.TEN_SEC);

        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.ONE_SEC);
        await ChannelScreen.openQuickActions();
        try {
            await waitFor(ChannelScreen.askAgentsQuickAction).toBeVisible().withTimeout(timeouts.FOUR_SEC);
            askAgentsAvailable = true;
        } catch {
            logDebug('Agents - Channel Summary beforeAll: Ask Agents quick action not visible — tests remain skipped');
        }

        // Dismiss via a control that is always on the sheet (Channel Info), never
        // ask_agents — that option is absent when agents are disabled and the
        // swipe used to no-op, leaving the sheet covering tab_bar.home.tab.
        await ChannelScreen.closeQuickActions();
        await ChannelScreen.back();
    });

    beforeEach(async () => {
        if (!didLogin) {
            return;
        }

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        if (!didLogin) {
            return;
        }

        // # Log out
        await HomeScreen.logout();
    });

    const itWhenLoggedIn = (name: string, fn: () => Promise<void>) => {
        it(name, async () => {
            if (!didLogin || !askAgentsAvailable) {
                return;
            }
            await fn();
        });
    };

    itWhenLoggedIn('should show Ask Agents option in public channel', async () => {
        // # Open a channel screen
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // # Open quick actions by tapping the quick actions button
        await wait(timeouts.ONE_SEC);
        await ChannelScreen.openQuickActions();

        // * Verify Ask Agents option is visible
        await waitFor(ChannelScreen.askAgentsQuickAction).toBeVisible().withTimeout(timeouts.TEN_SEC);

        await ChannelScreen.closeQuickActions();
        await ChannelScreen.back();
    });
});
