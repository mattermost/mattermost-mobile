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

    itNeedsStableIngress('MM-T6225_1 - should merge mm_blocks_actions query with block query on integration URL', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks button query');

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks button query', {
            text: marker,
            props: {
                mm_blocks: [
                    {
                        type: 'text',
                        text: 'Button merges action-level and block-level query into the integration URL.',
                    },
                    {
                        type: 'button',
                        text: 'Run query merge',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_query_btn',
                        query: {cli: 'from_block'},
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_query_btn: {
                        type: 'external',
                        url: MmBlocksTestHelper.integrationUrl('/mm_blocks_integration_echo_query'),
                        query: {srv: 'from_action'},
                        context: {},
                    },
                },
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await MmBlocksTestHelper.tapMmBlocksButton('detox_mm_blocks_query_btn');
        await MmBlocksTestHelper.openThreadForLastChannelPost(testChannel.id, marker);
        await MmBlocksTestHelper.waitForTextMatching(MmBlocksTestHelper.reply('query OK (cli=from_block&srv=from_action)'));
        await MmBlocksTestHelper.expectOnlyVisibleToYou();
        await ThreadScreen.back();
    });
});
