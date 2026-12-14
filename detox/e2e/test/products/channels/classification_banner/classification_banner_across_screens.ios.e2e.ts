// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {enableClassificationMarkings} from '@support/classification_test_helper';
import {Properties, Setup, System} from '@support/server_api';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {GlobalClassificationBanner} from '@support/ui/component';
import {
    ChannelListScreen,
    HomeScreen,
    LoginScreen,
    RecentMentionsScreen,
    SavedMessagesScreen,
    ServerScreen,
} from '@support/ui/screen';
import {isAndroid, reloadApp, timeouts, wait} from '@support/utils';
import {by, element, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

(isAndroid() ? describe.skip : describe)('Classification Banner - Visibility Across Screens', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;

    // Runs alone on the mutation server (detox/e2e/server_mutation_specs.json), so no lock is needed.
    beforeAll(async () => {
        requireMutationServer('classification_banner_across_screens');

        const {user} = await Setup.apiInit(siteOneUrl);
        testUser = user;

        await enableClassificationMarkings(siteOneUrl);
        await Properties.apiSetupClassificationWithBanner(siteOneUrl, {
            levelId: 'lvltopsecret00000000000000',
            user: testUser,
        });

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);

        await ChannelListScreen.toBeVisible();
        await reloadApp();
        await ChannelListScreen.toBeVisible();
        await wait(timeouts.TWO_SEC);
    });

    beforeEach(async () => {
        // Nothing else writes this server, so a flipped flag is a real bug, not something to re-enable.
        const {config: clientConfig} = await System.apiGetClientConfigOld(siteOneUrl);
        if (clientConfig?.FeatureFlagClassificationMarkings !== 'true') {
            throw new Error(`FeatureFlagClassificationMarkings flipped off mid-suite (client=${String(clientConfig?.FeatureFlagClassificationMarkings)})`);
        }
    });

    afterAll(async () => {
        if (!canMutateServer) {
            await HomeScreen.logout();
            return;
        }

        try {
            await Properties.apiCleanupClassification(siteOneUrl);
        } finally {
            await HomeScreen.logout();
        }
    });

    it('MM-T6209_1 - should display the classification banner on the Recent Mentions screen', async () => {
        await waitFor(element(by.id('tab_bar.mentions.tab'))).toExist().withTimeout(timeouts.TEN_SEC);
        await element(by.id('tab_bar.mentions.tab')).tap();
        await RecentMentionsScreen.toBeVisible();

        await GlobalClassificationBanner.toBeVisible();

        await element(by.id('tab_bar.home.tab')).tap();
        await ChannelListScreen.toBeVisible();
    });

    it('MM-T6210_1 - should display the classification banner on the Saved Messages screen', async () => {
        await waitFor(element(by.id('tab_bar.saved_messages.tab'))).toExist().withTimeout(timeouts.TEN_SEC);
        await element(by.id('tab_bar.saved_messages.tab')).tap();
        await SavedMessagesScreen.toBeVisible();

        await GlobalClassificationBanner.toBeVisible();

        await element(by.id('tab_bar.home.tab')).tap();
        await ChannelListScreen.toBeVisible();
    });
});
