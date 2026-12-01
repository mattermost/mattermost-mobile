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
import {getRandomId, timeouts} from '@support/utils';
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

    it('MM-T3250 - should update and display edited profile information on account screen', async () => {
        // # Open edit profile screen, update first name
        const newFirstName = `First${getRandomId(3)}`;
        await EditProfileScreen.open();
        await EditProfileScreen.firstNameInput.replaceText(newFirstName);
        await EditProfileScreen.saveButton.tap();

        // * Verify on account screen and updated first name is shown in display name
        await AccountScreen.toBeVisible();
        const {userInfoUserDisplayName} = AccountScreen.getUserInfo(testUser.id);
        await waitFor(userInfoUserDisplayName).toBeVisible().withTimeout(timeouts.TWO_SEC);
        await expect(userInfoUserDisplayName).toBeVisible();
    });
});
