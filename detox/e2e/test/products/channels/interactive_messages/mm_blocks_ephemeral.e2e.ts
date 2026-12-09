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
} from '@support/ui/screen';
import {expect} from 'detox';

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

    it('MM-T6230_1 - should render mm_blocks in an ephemeral post created via API', async () => {
        const marker = MmBlocksTestHelper.randomMarker('E2E mm_blocks ephemeral');
        const secondLine = 'Second line after divider.';

        await User.apiAdminLogin(siteOneUrl);
        await Post.apiCreatePostEphemeral(siteOneUrl, testUser.id, {
            channel_id: testChannel.id,
            message: 'E2E mm_blocks (ephemeral)',
            props: {
                mm_blocks: [
                    {type: 'text', text: marker},
                    {type: 'divider'},
                    {type: 'text', text: secondLine},
                ],
            },
        });

        await MmBlocksTestHelper.waitForPostText(marker);
        await MmBlocksTestHelper.expectOnlyVisibleToYou();
        await expect(element(by.text(secondLine))).toExist();
    });
});
