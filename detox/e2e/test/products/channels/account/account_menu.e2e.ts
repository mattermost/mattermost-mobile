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
    CustomStatusScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

describe('Account - Account Menu', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    beforeAll(async () => {
        const {user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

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

    it('MM-T4988_1 - should match elements on account screen', async () => {
        // * Verify basic elements on account screen
        const {userInfoProfilePicture, userInfoUserDisplayName, userInfoUsername} = AccountScreen.getUserInfo(testUser.id);

        await expect(userInfoProfilePicture).toExist();
        await expect(userInfoUserDisplayName).toHaveText(`${testUser.first_name} ${testUser.last_name} (${testUser.nickname})`);
        await expect(userInfoUsername).toHaveText(`@${testUser.username}`);
        await expect(AccountScreen.userPresenceOption).toBeVisible();
        await expect(AccountScreen.setStatusOption).toBeVisible();
        await expect(AccountScreen.yourProfileOption).toBeVisible();
        await expect(AccountScreen.settingsOption).toBeVisible();
        await expect(AccountScreen.logoutOption).toBeVisible();
    });

    it('MM-T4988_2 - should be able to set user presence', async () => {
        // The status update fires an async request before dismissing the sheet, which can hold
        // Detox's bridge past the Jest timeout — run unsynchronized and verify UI state instead.
        await disableSynchronization();
        try {
            // # Tap on user presence option and tap on offline user status option
            await AccountScreen.userPresenceOption.tap();
            await wait(timeouts.ONE_SEC);
            await AccountScreen.offlineUserStatusOption.tap();

            // * Verify on account screen and verify user presence icon and label are for offline user status
            await AccountScreen.toBeVisible();
            await wait(timeouts.TWO_SEC);
            await waitFor(AccountScreen.getUserPresenceIndicator('offline')).toExist().withTimeout(timeouts.TEN_SEC);
            await expect(AccountScreen.getUserPresenceLabel('offline')).toHaveText('Offline');

            // # Tap on user presence option and tap on do not disturb user status option
            await AccountScreen.userPresenceOption.tap();
            await wait(timeouts.ONE_SEC);
            await AccountScreen.dndUserStatusOption.tap();

            // * Verify on account screen and verify user presence icon and label are for do no disturb user status
            await AccountScreen.toBeVisible();
            await wait(timeouts.TWO_SEC);
            await waitFor(AccountScreen.getUserPresenceIndicator('dnd')).toExist().withTimeout(timeouts.TEN_SEC);
            await expect(AccountScreen.getUserPresenceLabel('dnd')).toHaveText('Do Not Disturb');

            // # Tap on user presence option and tap on away user status option
            await AccountScreen.userPresenceOption.tap();
            await wait(timeouts.ONE_SEC);
            await AccountScreen.awayUserStatusOption.tap();

            // * Verify on account screen and verify user presence icon and label are for away user status
            await AccountScreen.toBeVisible();
            await wait(timeouts.TWO_SEC);
            await waitFor(AccountScreen.getUserPresenceIndicator('away')).toExist().withTimeout(timeouts.TEN_SEC);
            await expect(AccountScreen.getUserPresenceLabel('away')).toHaveText('Away');

            // # Tap on user presence option and tap on online user status option
            await AccountScreen.userPresenceOption.tap();
            await wait(timeouts.ONE_SEC);
            await AccountScreen.onlineUserStatusOption.tap();

            // * Verify on account screen and verify user presence icon and label are for online user status
            await AccountScreen.toBeVisible();
            await wait(timeouts.TWO_SEC);
            await waitFor(AccountScreen.getUserPresenceIndicator('online')).toExist().withTimeout(timeouts.TEN_SEC);
            await expect(AccountScreen.getUserPresenceLabel('online')).toHaveText('Online');
        } finally {
            await enableSynchronization();
        }
    });

    it('MM-T3251 - should be able to set status from account screen', async () => {
        const statusEmoji = 'calendar';
        const statusText = 'In a meeting';
        const statusDuration = 'one_hour';

        // CustomStatusScreen.open scrolls the account list so Set status is hittable.
        await CustomStatusScreen.open();

        // # Select a suggested status and save
        const {customStatusSuggestion: inMeetingStatus} =
            CustomStatusScreen.getSuggestedCustomStatus(statusEmoji, statusText, statusDuration);
        await inMeetingStatus.tap();
        await CustomStatusScreen.doneButton.tap();

        // * Verify custom status appears on account screen
        await AccountScreen.waitForCustomStatus({emoji: statusEmoji, duration: statusDuration, text: statusText});

        // # Clear custom status
        await AccountScreen.clearCustomStatus();
    });

    it('MM-T4988_3 - should be able to go to custom status screen', async () => {
        // # Tap on set status option
        await AccountScreen.setStatusOption.tap();

        // * Verify on custom status screen
        await CustomStatusScreen.toBeVisible();

        // # Go back to account screen
        await CustomStatusScreen.close();
    });
});
