// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    AccountScreen,
    ChannelScreen,
    EditProfileScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Account - Account Menu', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testUser: any;
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testChannel = channel;

        // # Log in to server and go to account screen
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await AccountScreen.open();
    });

    beforeEach(async () => {
        // * Verify on account screen.
        try {
            await AccountScreen.toBeVisible();
        } catch {
            await AccountScreen.open();
            await AccountScreen.toBeVisible();
        }
    });

    afterAll(async () => {
        try {
            await ChannelScreen.back();
        } catch { /* not on channel screen */ }
        await HomeScreen.logout();
    });

    it('MM-T2056 - Username changes when viewed by other user', async () => {
        const message = `Test message ${getRandomId()}`;
        const newUsername = `nu${getRandomId()}`;
        await HomeScreen.channelListTab.tap();
        await ChannelScreen.open(channelsCategory, testChannel.name);
        const {post} = await ChannelScreen.postMessageAndVerify(message, testChannel.id, siteOneUrl);

        // Wait for keyboard to dismiss and message to be posted
        await wait(timeouts.TWO_SEC);

        const {postListPostItem, postListPostItemHeaderDisplayName} = ChannelScreen.getPostListPostItem(post.id, message);
        await waitFor(postListPostItem).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(postListPostItemHeaderDisplayName).toHaveText(testUser.username);

        // Also check profile screen
        await ChannelScreen.back();
        await AccountScreen.open();

        await waitFor(AccountScreen.yourProfileOption).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await AccountScreen.yourProfileOption.tap();
        await EditProfileScreen.toBeVisible();

        await EditProfileScreen.usernameInput.replaceText(newUsername);
        await EditProfileScreen.saveButton.tap();
        await AccountScreen.toBeVisible();

        // Wait briefly for the server to persist the username change and broadcast
        // the user_updated WebSocket event before navigating to the channel.
        await wait(timeouts.TWO_SEC);

        await HomeScreen.channelListTab.tap();
        await ChannelScreen.open(channelsCategory, testChannel.name);

        const {postListPostItemHeaderDisplayName: updatedUsername} = ChannelScreen.getPostListPostItem(post.id, message);
        await waitFor(updatedUsername).toHaveText(newUsername).withTimeout(timeouts.ONE_MIN);
    });
});
