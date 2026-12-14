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

    it('MM-T6216_1 - should omit malformed mm_blocks and render valid entries', async () => {
        const id = getRandomId();
        const marker = `E2E mm_blocks malformed ${id}`;
        const goodA = `MM_OK_A_${id}`;
        const goodB = `MM_OK_B_${id}`;
        const goodC = `MM_OK_C_${id}`;
        const goodD = `MM_OK_D_${id}`;

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks malformed', {
            text: marker,
            props: {
                mm_blocks: [
                    {type: 'text', text: goodA},
                    null,
                    'not-a-block-object',
                    {type: 'text', text: {nested: 'object-instead-of-string'}},
                    {type: 'text', text: goodB},
                    {type: 404},
                    {type: 'unknown_block_kind', text: 'dropped'},
                    {type: 'text', text: 'x', is_subtle: 'not-a-boolean'},
                    {type: 'text', text: 'y', extra_field: true},
                    {type: 'divider', invalid: 'extra-keys'},
                    {type: 'container', content: 'string-instead-of-array'},
                    {type: 'static_select', placeholder: 'p', options: {not: 'array'}},
                    {
                        type: 'collapsible',
                        header: 'string-instead-of-array',
                        content: [{type: 'text', text: 'inner'}],
                    },
                    {type: 'button', text: 'missing action_id'},
                    {type: 'image', url: 99999, alt_text: 'url-not-string'},
                    {type: 'column_set', columns: 'not-array'},
                    {type: 'column', items: 'not-array', width: 'auto'},
                    {type: 'divider'},
                    {type: 'text', text: goodC},
                    {type: 'text', text: goodD},
                ],
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await expect(element(by.text(goodA))).toExist();
        await expect(element(by.text(goodB))).toExist();
        await expect(element(by.text(goodC))).toExist();
        await expect(element(by.text(goodD))).toExist();
        await expect(element(by.text('nested'))).not.toExist();
        await expect(element(by.text('inner'))).not.toExist();
        await expect(element(by.text('missing action_id'))).not.toExist();
    });
});
