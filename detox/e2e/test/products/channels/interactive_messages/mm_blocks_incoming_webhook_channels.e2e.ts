// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
    ThreadScreen,
} from '@support/ui/screen';

// Entire suite needs stable ingress: trycloudflare post/render flakes the same as
// callbacks (CI a4c0e33 — T6215/T6216/T6228/T6229 waitForPostText failures).
const describeMmBlocks = hasStableWebhookIngress ? describe : describe.skip;
const itNeedsStableIngress = hasStableWebhookIngress ? it : it.skip;

describeMmBlocks('Interactive mm_blocks (incoming webhook)', () => {
    let testChannel: any;

    beforeAll(async () => {
        await MmBlocksTestHelper.requireWebhookSidecar();
        const setup = await MmBlocksTestHelper.setupChannelTest();
        testChannel = setup.channel;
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

    itNeedsStableIngress('MM-T6222_1 - should send selected channel id from static_select data_source channels', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks static_select channels');

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks static_select channels', {
            text: marker,
            props: {
                mm_blocks: [
                    {type: 'text', text: 'Pick a channel; selected_option should be the channel id.'},
                    {
                        type: 'static_select',
                        action_id: 'detox_mm_blocks_ds_channels',
                        placeholder: 'Pick a channel',
                        data_source: 'channels',
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_ds_channels: {
                        type: 'external',
                        url: MmBlocksTestHelper.integrationUrl('/mm_blocks_integration_static_select'),
                        context: {},
                    },
                },
            },
        });

        await MmBlocksTestHelper.openThreadForLastChannelPost(testChannel.id, marker);
        await MmBlocksTestHelper.tapMmBlocksStaticSelect('detox_mm_blocks_ds_channels');
        await MmBlocksTestHelper.selectIntegrationChannel(testChannel.id, testChannel.display_name);
        await MmBlocksTestHelper.waitForStaticSelectOkMessage(testChannel.id);
        await MmBlocksTestHelper.expectOnlyVisibleToYou();
        await ThreadScreen.back();
    });
});
