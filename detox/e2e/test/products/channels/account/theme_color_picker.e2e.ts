// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

/**
 * Test Cases Included:
 * - MM-T280: Theme Colors - Color picker
 */

import {Preference, Setup} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    AccountScreen,
    ChannelListScreen,
    DisplaySettingsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    SettingsScreen,
    ThemeDisplaySettingsScreen,
} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {expect} from 'detox';

// A minimal custom theme JSON — type must be 'custom' for the CustomTheme component to render
const CUSTOM_THEME_JSON = JSON.stringify({
    type: 'custom',
    sidebarBg: '#1e325c',
    sidebarText: '#ffffff',
    sidebarUnreadText: '#ffffff',
    sidebarTextHoverBg: '#233c74',
    sidebarTextActiveBorder: '#579eff',
    sidebarTextActiveColor: '#ffffff',
    sidebarHeaderBg: '#1e325c',
    sidebarTeamBarBg: '#1e325c',
    sidebarHeaderTextColor: '#ffffff',
    onlineIndicator: '#3db887',
    awayIndicator: '#ffd470',
    dndIndicator: '#f74343',
    mentionBg: '#579eff',
    mentionColor: '#ffffff',
    mentionHighlightBg: '#ffe577',
    mentionHighlightLink: '#2d6fb1',
    centerChannelBg: '#ffffff',
    centerChannelColor: '#3f4350',
    newMessageSeparator: '#ff8800',
    linkColor: '#2d6fb1',
    buttonBg: '#579eff',
    buttonColor: '#ffffff',
    errorTextColor: '#fd5960',
    codeTheme: 'github',
});

describe('Account - Theme Color Settings', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    beforeAll(async () => {
        const {team, user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

        // # Set a custom theme preference via API so the CustomTheme option renders in the theme screen
        // The 'custom.option' only renders when theme.type === 'custom' in the app state.
        await Preference.apiSaveUserPreferences(siteOneUrl, user.id, [{
            user_id: user.id,
            category: 'theme',
            name: team.id,
            value: CUSTOM_THEME_JSON,
        }]);

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T280 - Theme Colors - Color picker (custom theme option is available)', async () => {
        // # Go to Settings -> Display -> Theme
        await AccountScreen.open();
        await SettingsScreen.open();
        await DisplaySettingsScreen.open();
        await ThemeDisplaySettingsScreen.open();

        // * Verify the theme display settings screen is visible
        await ThemeDisplaySettingsScreen.toBeVisible();

        // * Verify the "Custom Theme" option is present in the list
        // Use whileElement scroll so the scroll only happens if the option is not yet visible
        await waitFor(ThemeDisplaySettingsScreen.customOption).toBeVisible().
            whileElement(by.id(ThemeDisplaySettingsScreen.testID.scrollView)).scroll(100, 'down');
        await expect(ThemeDisplaySettingsScreen.customOption).toBeVisible();

        // # Tap on Custom Theme to select it
        await ThemeDisplaySettingsScreen.customOption.tap();
        await wait(timeouts.ONE_SEC);

        // * Verify custom theme option is selected (check mark visible)
        await expect(ThemeDisplaySettingsScreen.customOptionSelected).toBeVisible();

        // # Tap back to save the custom theme selection
        await ThemeDisplaySettingsScreen.back();

        // * Verify on display settings screen and custom theme is shown
        // The theme.type value for a custom theme is 'custom' (lowercase) which is what the info field displays
        await DisplaySettingsScreen.toBeVisible();
        await expect(DisplaySettingsScreen.themeOptionInfo).toHaveText('custom');

        // # Go back into theme settings and restore Denim (default)
        await ThemeDisplaySettingsScreen.open();
        await ThemeDisplaySettingsScreen.denimOption.tap();
        await ThemeDisplaySettingsScreen.back();

        // * Verify Denim is restored
        await DisplaySettingsScreen.toBeVisible();
        await expect(DisplaySettingsScreen.themeOptionInfo).toHaveText('Denim');

        // # Navigate back to channel list
        await DisplaySettingsScreen.back();
        await SettingsScreen.close();
        await HomeScreen.channelListTab.tap();
    });
});
