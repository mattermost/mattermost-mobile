// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {MmBlocksTestHelper} from '@support/mm_blocks_test_helper';
import {
    Channel,
    Post,
    User,
} from '@support/server_api';
import {siteOneUrl, hasStableWebhookIngress} from '@support/test_config';
import {
    ChannelScreen,
    HomeScreen,
} from '@support/ui/screen';
import {expect} from 'detox';

// T6230 is API-only (always run). Callback specs need Mattermost→sidecar reachability.
const itNeedsStableIngress = hasStableWebhookIngress ? it : it.skip;

describe('Interactive mm_blocks (ephemeral post)', () => {
    let testChannel: any;
    let testTeam: any;
    let testUser: any;

    beforeAll(async () => {
        // Callback specs need the sidecar; render-only T6230 uses the Post API only.
        if (hasStableWebhookIngress) {
            await MmBlocksTestHelper.requireWebhookSidecar();
        }
        const setup = await MmBlocksTestHelper.setupChannelTest();
        testChannel = setup.channel;
        testTeam = setup.team;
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

    itNeedsStableIngress('MM-T6240_1 - should navigate via openURL action from ephemeral mm_blocks button', async () => {
        const anchorMarker = MmBlocksTestHelper.randomMarker('E2E mm_blocks eph openurl anchor');
        const ephemeralMarker = MmBlocksTestHelper.randomMarker('E2E mm_blocks eph openurl');

        const {channel: targetChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id});
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, targetChannel.id);
        const targetChannelPath = `/${testTeam.name}/channels/${targetChannel.name}`;

        const {post: anchor} = await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: anchorMarker,
        });

        await User.apiAdminLogin(siteOneUrl);
        await Post.apiCreatePostEphemeral(siteOneUrl, testUser.id, {
            channel_id: testChannel.id,
            root_id: anchor.id,
            message: 'E2E mm_blocks (ephemeral + openURL)',
            props: {
                mm_blocks: [
                    {type: 'text', text: ephemeralMarker},
                    {
                        type: 'button',
                        text: 'Go to target channel',
                        style: 'primary',
                        action_id: 'detox_mm_blocks_openurl_eph',
                    },
                ],
                mm_blocks_actions: {
                    detox_mm_blocks_openurl_eph: {
                        type: 'openURL',
                        url: targetChannelPath,
                        query: {mm_openurl: 'from_action_eph'},
                    },
                },
            },
        });

        await MmBlocksTestHelper.waitForPostText(anchorMarker);
        await MmBlocksTestHelper.openThreadForPost(anchor.id, anchorMarker);
        await MmBlocksTestHelper.waitForPostText(ephemeralMarker);
        await MmBlocksTestHelper.tapMmBlocksButton('detox_mm_blocks_openurl_eph');

        await expect(ChannelScreen.headerTitle).toHaveText(targetChannel.display_name);
    });
});
