// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {Channel} from '@support/server_api';
import {siteOneUrl, hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
} from '@support/ui/screen';
import {expect} from 'detox';

// Entire suite needs stable ingress: trycloudflare post/render flakes the same as
// callbacks (CI a4c0e33 — T6215/T6216/T6228/T6229 waitForPostText failures).
const describeMmBlocks = hasStableWebhookIngress ? describe : describe.skip;
const itNeedsStableIngress = hasStableWebhookIngress ? it : it.skip;

describeMmBlocks('Interactive mm_blocks (incoming webhook)', () => {
    let testChannel: any;
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        await MmBlocksTestHelper.requireWebhookSidecar();
        const setup = await MmBlocksTestHelper.setupChannelTest();
        testChannel = setup.channel;
        testTeam = setup.team;
        testUser = setup.user;
    });

    beforeEach(() => {
        MmBlocksTestHelper.assertSuiteRunnable();
    });

    afterEach(async () => {
        try {
            await MmBlocksTestHelper.ensureOnChannelScreen();
        } catch {
            // Next test will re-assert / abort if the suite is blocked.
        }
    });

    afterAll(async () => {
        try {
            await MmBlocksTestHelper.ensureOnChannelScreen();
            await ChannelScreen.back();
        } catch {
            // Relaunch recovery may already be on the channel list (CI 30340678924).
        }
        await HomeScreen.logout();
    });

    itNeedsStableIngress('MM-T6224_1 - should navigate via openURL action from mm_blocks button', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks openURL');
        const {channel: targetChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, targetChannel.id);

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks openURL', {
            text: marker,
            props: {
                mm_blocks: [
                    {type: 'text', text: 'Use the button to jump to the target channel via openURL.'},
                    {
                        type: 'button',
                        text: 'Go to target channel',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_openurl',
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_openurl: {
                        type: 'openURL',
                        url: `/${testTeam.name}/channels/${targetChannel.name}`,
                        query: {mm_openurl: 'from_action'},
                    },
                },
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await MmBlocksTestHelper.tapMmBlocksButton('detox_mm_blocks_openurl');
        await expect(ChannelScreen.headerTitle).toHaveText(targetChannel.display_name);
        await ChannelScreen.back();
        await ChannelScreen.open(MmBlocksTestHelper.CHANNELS_CATEGORY, testChannel.name);
    });
});
