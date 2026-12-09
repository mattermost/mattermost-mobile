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
    TableScreen,
} from '@support/ui/screen';
import {isIos, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Messaging - Markdown Table', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        // # Log in to server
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

    it('MM-T4899_5 - should be able to open markdown table in full view and allow both horizontal and vertical scrolls', async () => {
        // # Open a channel screen and post a markdown table with more columns and rows past horizontal and vertical views
        const markdownTable =
            '| Header | Header | Header | Header | Header | Header | Header | Header last |\n' +
            '| :-- | :-: | --: | --: | :-- | :-: | --: | --: |\n' +
            '| Left | Center | Right | Right | Left | Center | Right | Right |\n'.repeat(30) +
            '| Left | Center | Right | Right | Left | Center | Right | Right last |\n';
        await Post.apiCreatePost(siteOneUrl, {
            channelId: testChannel.id,
            message: markdownTable,
        });
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // * Verify table is displayed with some right columns and bottom rows not visible.
        // Poll for the post — large table posts can take a moment to persist via API sync.
        let post: {id: string} | undefined;
        const postDeadline = Date.now() + timeouts.TEN_SEC;
        /* eslint-disable no-await-in-loop */
        while (!post?.id && Date.now() < postDeadline) {
            const result = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
            post = result?.post;
            if (!post?.id) {
                await wait(500);
            }
        }
        /* eslint-enable no-await-in-loop */
        if (!post?.id) {
            throw new Error('Expected markdown table post to exist in channel');
        }
        const {postListPostItemTable, postListPostItemTableExpandButton} = ChannelScreen.getPostListPostItem(post.id);
        await expect(postListPostItemTable).toBeVisible(50);
        await expect(element(by.text('Header last'))).not.toBeVisible();
        await expect(element(by.text('Right last'))).not.toBeVisible();

        // # Expand to full view
        await waitFor(postListPostItemTableExpandButton).toBeVisible().whileElement(by.id(ChannelScreen.postList.testID.flatList)).scroll(50, 'down');
        await postListPostItemTableExpandButton.tap();
        await TableScreen.toBeVisible();
        await expect(element(by.text('Header last'))).not.toBeVisible();
        await expect(element(by.text('Right last'))).not.toBeVisible();

        // * Verify table screen is scrollable to the right and scrollable to the bottom
        await waitFor(element(by.text('Header last'))).toBeVisible(50).whileElement(by.id(TableScreen.testID.tableScrollView)).scroll(150, 'right');
        await expect(element(by.text('Right last'))).not.toBeVisible();
        const expectedElement = element(by.text('Right last'));
        if (isIos()) {
            // Full-view tables render every row, so waitFor(toExist) returns before any
            // scroll. Drive the scroller until the header leaves the viewport, then until
            // the last cell is actually visible.
            await waitFor(element(by.text('Header last'))).not.toBeVisible().whileElement(by.id(TableScreen.testID.tableScrollView)).scroll(200, 'down');
            await waitFor(expectedElement).toBeVisible(25).whileElement(by.id(TableScreen.testID.tableScrollView)).scroll(200, 'down');
        } else {
            await expect(expectedElement).toExist();
        }

        // # Go back to channel list screen
        await TableScreen.back();
        await ChannelScreen.back();
    });
});
