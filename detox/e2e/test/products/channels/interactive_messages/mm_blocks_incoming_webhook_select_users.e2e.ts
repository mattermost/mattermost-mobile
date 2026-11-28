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
    let testUser: any;

    beforeAll(async () => {
        await MmBlocksTestHelper.requireWebhookSidecar();
        const setup = await MmBlocksTestHelper.setupChannelTest();
        testChannel = setup.channel;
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

    itNeedsStableIngress('MM-T6221_1 - should send selected user id from static_select data_source users', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks static_select users');

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks static_select users', {
            text: marker,
            props: {
                mm_blocks: [
                    {type: 'text', text: 'Pick a user; selected_option should be the user id.'},
                    {
                        type: 'static_select',
                        action_id: 'detox_mm_blocks_ds_users',
                        placeholder: 'Pick a user',
                        data_source: 'users',
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_ds_users: {
                        type: 'external',
                        url: MmBlocksTestHelper.integrationUrl('/mm_blocks_integration_static_select'),
                        context: {},
                    },
                },
            },
        });

        await MmBlocksTestHelper.openThreadForLastChannelPost(testChannel.id, marker);
        await MmBlocksTestHelper.tapMmBlocksStaticSelect('detox_mm_blocks_ds_users');
        await MmBlocksTestHelper.selectIntegrationUser(testUser.id, testUser.username);
        await MmBlocksTestHelper.waitForStaticSelectOkMessage(testUser.id);
        await MmBlocksTestHelper.expectOnlyVisibleToYou();
        await ThreadScreen.back();
    });
});
