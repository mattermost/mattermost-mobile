// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import path from 'path';

import {
    Post,
    Setup,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {expect} from 'detox';

const FIXTURES_DIR = path.resolve(__dirname, '../../../../support/fixtures');

describe('Messaging - File Type Preview', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T3244_3 - should render audio file attachment with inline player', async () => {
        // # Upload an MP3 audio file via API and post it to the channel
        const {fileId} = await Post.apiUploadFileToChannel(
            siteOneUrl,
            testChannel.id,
            path.join(FIXTURES_DIR, 'audio.mp3'),
        );
        const {post} = await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: '',
            fileIds: [fileId],
        });

        // # Open the channel and wait for the post to be visible
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);
        const {postListPostItem} = ChannelScreen.getPostListPostItem(post.id, '');
        await waitFor(postListPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // * Verify the audio attachment renders the inline player file container.
        const fileContainer = element(by.id(`${fileId}-file-container`));
        await waitFor(fileContainer).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(fileContainer).toBeVisible();

        // # Go back to channel list
        await ChannelScreen.back();
    });

    it('MM-T3244_4 - should render generic text file attachment as file card', async () => {
        // # Upload a plain text file via API and post it to the channel
        const {fileId} = await Post.apiUploadFileToChannel(
            siteOneUrl,
            testChannel.id,
            path.join(FIXTURES_DIR, 'sample.txt'),
        );
        const {post} = await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: '',
            fileIds: [fileId],
        });

        // # Open the channel and wait for the post to be visible
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);
        const {postListPostItem} = ChannelScreen.getPostListPostItem(post.id, '');
        await waitFor(postListPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // * Verify the text file attachment renders as a generic file card.
        const fileContainer = element(by.id(`${fileId}-file-container`));
        await waitFor(fileContainer).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(fileContainer).toBeVisible();

        // # Go back to channel list
        await ChannelScreen.back();
    });
});
