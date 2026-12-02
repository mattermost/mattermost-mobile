// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Setup,
    System,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {
    ChannelScreen,
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {buildMessageOfLength} from '@support/utils';
import {expect} from 'detox';

describe('Messaging - Message Draft', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let maxPostSize: number;
    let testChannel: any;

    beforeAll(async () => {
        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;

        // The server computes this; it rose from 16383 to 262144 on server main.
        maxPostSize = await System.apiGetMaxPostSize(siteOneUrl);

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

    it('MM-T4781_3 - should show character count warning when message exceeds character limit', async () => {
        // # Open a channel screen and create a message draft one rune over the server's limit
        let message = buildMessageOfLength(maxPostSize + 1);
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.postInput.tap();
        await ChannelScreen.postInput.clearText();
        await ChannelScreen.postInput.replaceText(message);

        // * Verify warning message is displayed and send button is disabled
        await expect(Alert.messageLengthTitle).toBeVisible();
        await expect(element(by.text(`Your current message is too long. Current character count: ${maxPostSize + 1}/${maxPostSize}`)).atIndex(0)).toBeVisible();
        await Alert.dismissMessageLengthAlert();
        await expect(ChannelScreen.sendButtonDisabled).toBeVisible();

        // # Replace message draft with a length exactly at the limit
        message = buildMessageOfLength(maxPostSize);
        await ChannelScreen.postInput.replaceText(message);

        // * Verify warning message is not displayed and send button is enabled
        await expect(Alert.messageLengthTitle).not.toBeVisible();
        await expect(element(by.text(`Your current message is too long. Current character count: ${maxPostSize}/${maxPostSize}`)).atIndex(0)).not.toBeVisible();
        await expect(ChannelScreen.sendButton).toBeVisible();

        // # Clear post draft and go back to channel list screen
        await ChannelScreen.postInput.clearText();
        await ChannelScreen.back();
    });
});
