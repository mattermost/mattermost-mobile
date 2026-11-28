// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {
    Post,
    User,
} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {siteOneUrl, hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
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

    itNeedsStableIngress('MM-T6219_1 - should keep webhook username override after integration update', async () => {
        await User.apiAdminLogin(siteOneUrl);
        await assertServerBaseline(siteOneUrl, ['ServiceSettings.EnablePostUsernameOverride']);

        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks override author');
        const overrideAuthorName = 'Detox mm_blocks override';

        await MmBlocksTestHelper.postIncomingWebhookBlocks(testChannel.id, 'Detox mm_blocks override author', {
            username: overrideAuthorName,
            text: marker,
            props: {
                mm_blocks: [
                    {type: 'text', text: 'Tap apply; author label must stay overridden.'},
                    {
                        type: 'button',
                        text: 'Apply update',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_apply_update_override',
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_apply_update_override: {
                        type: 'external',
                        url: MmBlocksTestHelper.integrationUrl('/mm_blocks_integration_update'),
                        context: {},
                    },
                },
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        const {post: overridePost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        await MmBlocksTestHelper.expectPostAuthorName(overrideAuthorName, marker, 'channel');
        await MmBlocksTestHelper.tapMmBlocksButton('detox_mm_blocks_apply_update_override');
        await MmBlocksTestHelper.waitForTextInChannelPost(overridePost.id, MmBlocksTestHelper.UPDATED_MARKER);
        await MmBlocksTestHelper.expectChannelPostAuthorName(overrideAuthorName, overridePost.id);
    });
});
