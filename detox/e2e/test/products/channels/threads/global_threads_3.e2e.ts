// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Post,
    Setup,
} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    GlobalThreadsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait, waitForElementToExist} from '@support/utils';
import {waitFor} from 'detox';

describe('Threads - Global Threads', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testUser: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testUser = user;

        // # Assert server baseline (CRT always_on, ThreadAutoFollow) for thread UI.
        await assertServerBaseline(siteOneUrl, [
            'ServiceSettings.CollapsedThreads',
            'ServiceSettings.ThreadAutoFollow',
        ]);

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await ChannelListScreen.toBeVisible();
        await waitForElementToExist(ChannelListScreen.threadsButton, timeouts.HALF_MIN);
    });

    beforeEach(async () => {
        // # Reset to the channel list even if the previous thread back navigation returned to its channel.
        await ChannelListScreen.open();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4805_5 - should not display a thread a user replied to but not followed', async () => {
        // # Create a thread started by another user which the current user replied to and current user unfollows the thread
        const parentMessage = `Message ${getRandomId()}`;
        const {post: parentPost} = await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: parentMessage,
        });
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.openReplyThreadFor(parentPost.id, parentMessage);
        await ThreadScreen.postMessage(`${parentMessage} reply`);
        await wait(timeouts.TWO_SEC);
        await ThreadScreen.followingButton.tap();

        // * Verify thread is not followed by the current user
        await waitFor(ThreadScreen.followButton).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen, then go to global threads screen, and tap on all your threads button
        await ThreadScreen.back();
        await ChannelScreen.back();
        await GlobalThreadsScreen.open();
        await GlobalThreadsScreen.headerAllThreadsButton.tap();

        // * Verify the thread replied to by the current user is not displayed
        await waitFor(GlobalThreadsScreen.getThreadItem(parentPost.id)).not.toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list screen
        await GlobalThreadsScreen.back();
    });
});
