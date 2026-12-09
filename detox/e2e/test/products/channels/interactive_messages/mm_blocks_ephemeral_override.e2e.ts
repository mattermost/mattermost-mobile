// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {
    Post,
    User,
} from '@support/server_api';
import {siteOneUrl, hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
    ThreadScreen,
} from '@support/ui/screen';

// T6230 is API-only (always run). Callback specs need Mattermost→sidecar reachability.
const itNeedsStableIngress = hasStableWebhookIngress ? it : it.skip;

describe('Interactive mm_blocks (ephemeral post)', () => {
    let testChannel: any;
    let testUser: any;

    beforeAll(async () => {
        // Callback specs need the sidecar; render-only T6230 uses the Post API only.
        if (hasStableWebhookIngress) {
            await MmBlocksTestHelper.requireWebhookSidecar();
        }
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

    itNeedsStableIngress('MM-T6235_1 - should let block query override duplicate mm_blocks_actions query keys', async () => {
        const anchorMarker = MmBlocksTestHelper.randomMarker('E2E mm_blocks eph override anchor');
        const ephemeralMarker = MmBlocksTestHelper.randomMarker('E2E mm_blocks eph query override');

        const {post: anchor} = await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: anchorMarker,
        });

        await User.apiAdminLogin(siteOneUrl);
        await Post.apiCreatePostEphemeral(siteOneUrl, testUser.id, {
            channel_id: testChannel.id,
            root_id: anchor.id,
            message: 'E2E mm_blocks (ephemeral + query override)',
            props: {
                mm_blocks: [
                    {type: 'text', text: ephemeralMarker},
                    {
                        type: 'button',
                        text: 'Override dup key',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_query_override_eph',
                        query: {dup: 'from_block'},
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_query_override_eph: {
                        type: 'external',
                        url: MmBlocksTestHelper.integrationUrl('/mm_blocks_integration_echo_query'),
                        query: {dup: 'from_action'},
                        context: {},
                    },
                },
            },
        });

        await MmBlocksTestHelper.waitForPostText(anchorMarker);
        await MmBlocksTestHelper.openThreadForPost(anchor.id, anchorMarker);
        await MmBlocksTestHelper.waitForPostText(ephemeralMarker);
        await MmBlocksTestHelper.tapMmBlocksButton('detox_mm_blocks_query_override_eph');

        await MmBlocksTestHelper.waitForTextMatching(MmBlocksTestHelper.reply('query OK (dup=from_block)'));

        await ThreadScreen.back();
    });
});
