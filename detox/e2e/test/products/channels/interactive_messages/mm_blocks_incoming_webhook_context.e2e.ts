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

    itNeedsStableIngress('MM-T6223_1 - should send mm_blocks_actions context to integration', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks action_context');
        const contextMarker = MmBlocksTestHelper.randomMarker('ctx');

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks context', {
            text: marker,
            props: {
                mm_blocks: [
                    {
                        type: 'text',
                        text: 'Tap the button; the integration should receive mm_blocks_actions.context.',
                    },
                    {
                        type: 'button',
                        text: 'Verify context',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_echo_ctx',
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_echo_ctx: {
                        type: 'external',
                        url: MmBlocksTestHelper.integrationUrl('/mm_blocks_integration_echo_context'),
                        context: {test_marker: contextMarker},
                    },
                },
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await MmBlocksTestHelper.tapMmBlocksButton('detox_mm_blocks_echo_ctx');
        await MmBlocksTestHelper.openThreadForLastChannelPost(testChannel.id, marker);
        await MmBlocksTestHelper.waitForContextOkMessage(contextMarker);
        await MmBlocksTestHelper.expectOnlyVisibleToYou();
        await ThreadScreen.back();
    });
});
