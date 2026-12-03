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
    EmailNotificationSettingsScreen,
    HomeScreen,
    LoginScreen,
    NotificationSettingsScreen,
    ServerScreen,
    SettingsScreen,
} from '@support/ui/screen';
import {expect} from 'detox';

describe('Account - Settings - Email Notification Settings', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    beforeAll(async () => {
        const {user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

        // # Log in to server, open account screen, open settings screen, open notification settings screen, and go to email notification settings screen
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await AccountScreen.open();
        await SettingsScreen.open();
        await NotificationSettingsScreen.open();
        await EmailNotificationSettingsScreen.open();
    });

    beforeEach(async () => {
        // * Verify on email notification settings screen
        await EmailNotificationSettingsScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await EmailNotificationSettingsScreen.back();
        await NotificationSettingsScreen.back();
        await SettingsScreen.close();
        await HomeScreen.logout();
    });

    it('MM-T5109_1 - should match elements on email notification settings screen', async () => {
        // * Verify basic elements on email notification settings screen
        await expect(EmailNotificationSettingsScreen.backButton).toBeVisible();
        await expect(EmailNotificationSettingsScreen.immediatelyOption).toBeVisible();
        await expect(EmailNotificationSettingsScreen.neverOption).toBeVisible();
        await expect(EmailNotificationSettingsScreen.emailThreadsOptionToggledOn).toBeVisible();
    });
});
