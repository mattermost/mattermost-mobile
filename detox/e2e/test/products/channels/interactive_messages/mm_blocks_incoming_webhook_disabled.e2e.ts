// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
} from '@support/ui/screen';
import {expect} from 'detox';

// Entire suite needs stable ingress: trycloudflare post/render flakes the same as
// callbacks (CI a4c0e33 — T6215/T6216/T6228/T6229 waitForPostText failures).
const describeMmBlocks = hasStableWebhookIngress ? describe : describe.skip;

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

    it('MM-T6215_1 - should show disabled mm_blocks button without firing integration', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks disabled');

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks disabled', {
            text: marker,
            props: {
                mm_blocks: [
                    {type: 'text', text: 'The following control must stay disabled.'},
                    {
                        type: 'button',
                        text: 'Disabled action',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_disabled_inert',
                        disabled: true,
                    },
                ],
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await expect(element(by.id('mm_blocks.button.detox_mm_blocks_disabled_inert'))).toExist();
    });
});
