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
    EditProfileScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {isIos} from '@support/utils';
import {expect} from 'detox';

describe('Account - Edit Profile', () => {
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
        // * Verify on account screen
        await AccountScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T4989_1 - should match elements on edit profile screen', async () => {
        // # Open edit profile screen
        await EditProfileScreen.open();

        // * Verify basic elements on edit profile screen
        await expect(EditProfileScreen.closeButton).toBeVisible();
        await expect(EditProfileScreen.saveButton).toBeVisible();
        await expect(EditProfileScreen.getEditProfilePicture(testUser.id)).toExist();
        await waitFor(EditProfileScreen.firstNameInput).toExist().withTimeout(2000);
        if (isIos()) {
            await expect(EditProfileScreen.firstNameInput).toHaveValue(testUser.first_name);
            await expect(EditProfileScreen.lastNameInput).toHaveValue(testUser.last_name);
            await expect(EditProfileScreen.usernameInput).toHaveValue(testUser.username);
            await expect(EditProfileScreen.emailInputDisabled).toHaveValue(testUser.email);
            await expect(EditProfileScreen.nicknameInput).toHaveValue(testUser.nickname);
            await expect(EditProfileScreen.positionInput).toHaveValue(testUser.position);
        } else {
            await expect(EditProfileScreen.firstNameInput).toHaveText(testUser.first_name);
            await expect(EditProfileScreen.lastNameInput).toHaveText(testUser.last_name);
            await expect(EditProfileScreen.usernameInput).toHaveText(testUser.username);
            await expect(EditProfileScreen.emailInputDisabled).toHaveText(testUser.email);
            await expect(EditProfileScreen.nicknameInput).toHaveText(testUser.nickname);
            await expect(EditProfileScreen.positionInput).toHaveText(testUser.position);
        }
        await expect(EditProfileScreen.emailInputDescription).toHaveText('Email must be updated using a web client or desktop application.');

        // # Go back to account screen
        await EditProfileScreen.close();
    });
});
