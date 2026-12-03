// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Setup,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelScreen,
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, isIos, timeouts, wait, waitForElementToExist, waitForElementToHaveText} from '@support/utils';
import {expect} from 'detox';

describe('Channels - Channel Post List', () => {
    const serverOneDisplayName = 'Server 1';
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

    it('MM-T4773_1 - should match elements on channel screen', async () => {
        // # Open a channel screen
        await ChannelScreen.open('channels', testChannel.name);

        // * Verify basic elements on channel screen
        await expect(ChannelScreen.backButton).toExist();
        await expect(ChannelScreen.headerTitle).toHaveText(testChannel.display_name);

        if (isIos()) {
            await disableSynchronization();
            try {
                /* eslint-disable no-await-in-loop -- bounded scroll toward the intro footer */
                for (let i = 0; i < 6; i++) {
                    try {
                        await expect(ChannelScreen.introDisplayName).toExist();
                        break;
                    } catch {
                        try {
                            await ChannelScreen.postList.getFlatList().scroll(250, 'down', 0.5, 0.5);
                        } catch {
                            // List edge.
                        }
                        await wait(timeouts.HALF_SEC);
                    }
                }
                /* eslint-enable no-await-in-loop */
            } finally {
                await enableSynchronization();
            }
        }
        await ChannelScreen.waitForIntro(
            () => waitForElementToHaveText(ChannelScreen.introDisplayName, testChannel.display_name, timeouts.HALF_MIN),
            {category: 'channels', channelName: testChannel.name},
        );
        await expect(ChannelScreen.introSetHeaderAction).toExist();
        await expect(ChannelScreen.introChannelInfoAction).toExist();
        await expect(ChannelScreen.postList.getFlatList()).toExist();
        await expect(ChannelScreen.postDraft).toExist();
        await expect(ChannelScreen.postInput).toExist();
        await expect(ChannelScreen.atInputQuickAction).toExist();
        await expect(ChannelScreen.slashInputQuickAction).toExist();

        // # Tap on attachment action to open file attachment options
        const attachmentAction = element(by.id('channel.post_draft.quick_actions.attachment_action'));
        await expect(attachmentAction).toExist();
        await attachmentAction.tap();

        // * Verify file attachment options and its items are visible
        await waitForElementToExist(element(by.id('file_attachment.photo_library')), timeouts.TEN_SEC);
        await expect(element(by.id('file_attachment.take_photo'))).toExist();
        await expect(element(by.id('file_attachment.take_video'))).toExist();
        await expect(element(by.id('file_attachment.attach_file'))).toExist();

        // # Close attachment options by swiping down on a sheet item
        await element(by.id('file_attachment.photo_library')).swipe('down', 'fast', 0.5);

        await expect(ChannelScreen.sendButtonDisabled).toExist();

        // # Go back to channel list screen
        await ChannelScreen.back();
    });
});
