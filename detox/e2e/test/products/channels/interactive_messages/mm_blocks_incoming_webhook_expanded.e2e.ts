// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
} from '@support/ui/screen';
import {getRandomId} from '@support/utils';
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

    it('MM-T6229_1 - should start expanded when collapsible collapsed is false', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks collapsible expanded');
        const headerLabel = `Detox collapsible open header ${getRandomId()}`;
        const bodyLabel = `Detox collapsible open body ${getRandomId()}`;

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks collapsible expanded', {
            text: marker,
            props: {
                mm_blocks: [{
                    type: 'collapsible',
                    collapsed: false,
                    header: [{type: 'text', text: headerLabel}],
                    content: [{type: 'text', text: bodyLabel}],
                }],
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await expect(element(by.text(headerLabel))).toExist();
        await MmBlocksTestHelper.expectCollapsibleBodyVisibility(bodyLabel, true);
        await MmBlocksTestHelper.tapCollapsibleHeader(headerLabel);
        await MmBlocksTestHelper.expectCollapsibleBodyVisibility(bodyLabel, false);
        await MmBlocksTestHelper.tapCollapsibleHeader(headerLabel);
        await MmBlocksTestHelper.expectCollapsibleBodyVisibility(bodyLabel, true);
    });
});
