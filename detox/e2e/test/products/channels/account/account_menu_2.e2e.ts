// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup, User} from '@support/server_api';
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
    SettingsScreen,
} from '@support/ui/screen';
import {timeouts} from '@support/utils';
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

    it('MM-T4988_4 - should be able to go to edit profile screen', async () => {
        // # Tap on your profile option
        await AccountScreen.yourProfileOption.tap();

        // * Verify on edit profile screen
        await EditProfileScreen.toBeVisible();

        // # Go back to account screen
        await EditProfileScreen.close();
    });

    it('MM-T4988_5 - should be able to go to settings screen', async () => {
        // # Tap on settings option
        await AccountScreen.settingsOption.tap();

        // * Verify on settings screen
        await SettingsScreen.toBeVisible();

        // # Go back to account screen
        await SettingsScreen.close();
    });

    it('MM-T3472 - should be able to add Nickname', async () => {
        const nickname = 'nickname';
        const existingNickname = testUser.nickname;

        await AccountScreen.yourProfileOption.tap();
        await EditProfileScreen.toBeVisible();

        await EditProfileScreen.nicknameInput.replaceText(nickname);
        await EditProfileScreen.saveButton.tap();
        await AccountScreen.toBeVisible();

        // Verify nickname is shown in the profile screen
        await AccountScreen.yourProfileOption.tap();
        await EditProfileScreen.toBeVisible();
        await waitFor(EditProfileScreen.nicknameInput).toHaveText(nickname).withTimeout(timeouts.TEN_SEC);

        // Verify nickname is different than previous nickname
        const {user} = await User.apiGetUserById(siteOneUrl, testUser.id);
        if (existingNickname === user.nickname) {
            throw new Error('Nickname was not updated');
        }

        // # Go back to account screen
        await EditProfileScreen.close();

    });

    it('MM-T3472 - should show error when Username is updated with invalid characters', async () => {
        await AccountScreen.yourProfileOption.tap();
        await EditProfileScreen.toBeVisible();

        await EditProfileScreen.usernameInput.typeText('+new');
        await EditProfileScreen.saveButton.tap();

        await waitFor(AccountScreen.accountScreen).not.toBeVisible().withTimeout(timeouts.TWO_SEC);
        await EditProfileScreen.toBeVisible();
        await expect(EditProfileScreen.usernameInputError).toHaveText('Username must begin with a letter, and contain between 3 to 22 lowercase characters made up of numbers, letters, and the symbols \".\", \"-\", and \"_\".');
        await EditProfileScreen.close();
    });
});
