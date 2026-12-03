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
    DisplaySettingsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    SettingsScreen,
    ThemeDisplaySettingsScreen,
} from '@support/ui/screen';
import {expect} from 'detox';

describe('Account - Settings - Theme Display Settings', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    beforeAll(async () => {
        const {user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

        // # Log in to server, open account screen, open settings screen, open display settings screen, and go to theme display settings
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await AccountScreen.open();
        await SettingsScreen.open();
        await DisplaySettingsScreen.open();
        await ThemeDisplaySettingsScreen.open();
    });

    beforeEach(async () => {
        // * Verify on theme display settings screen
        await ThemeDisplaySettingsScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await ThemeDisplaySettingsScreen.back();
        await DisplaySettingsScreen.back();
        await SettingsScreen.close();
        await HomeScreen.logout();
    });

    it('MM-T5111_1 - should match elements on theme display settings screen', async () => {
        // * Verify basic elements on theme display settings screen
        await expect(ThemeDisplaySettingsScreen.denimOption).toBeVisible();
        await expect(ThemeDisplaySettingsScreen.sapphireOption).toBeVisible();
        await expect(ThemeDisplaySettingsScreen.quartzOption).toBeVisible();
        await expect(ThemeDisplaySettingsScreen.indigoOption).toBeVisible();
        await expect(ThemeDisplaySettingsScreen.onyxOption).toBeVisible();
    });
});
