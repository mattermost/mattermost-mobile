// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    cleanUpAfterDialogTest,
    ensureDialogClosed,
    ensureDialogOpen,
    logOutAfterDialogSuite,
    postSlashCommandDirect,
    selectChannel,
    selectUser,
    setUpDialogSuite,
    waitForDialogSelectorButton,
} from '@support/interactive_dialog_plugin_helper';
import {Post} from '@support/server_api';
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {siteOneUrl} from '@support/test_config';
import {
    ChannelScreen,
    IntegrationSelectorScreen,
    InteractiveDialogScreen,
} from '@support/ui/screen';
import {wait} from '@support/utils';
import {expect} from 'detox';

// Runs on the pool servers: every full-suite server has the demo plugin, in DialogOnlyMode, and this spec
// changes no server-wide state.
describe('Interactive Dialog - Basic Dialog (Plugin)', () => {
    const channelsCategory = 'channels';
    let testChannel: any;
    let testUser: any;
    let setupFailed = false;

    beforeAll(async () => {
        try {
            ({channel: testChannel, user: testUser} = await setUpDialogSuite(channelsCategory));
        } catch (error) {
            setupFailed = true;
            throw error;
        }
    }, DEMO_PLUGIN_SETUP_TIMEOUT);

    afterAll(async () => {
        await logOutAfterDialogSuite();
    });

    afterEach(async () => {
        if (setupFailed) {
            return;
        }
        await cleanUpAfterDialogTest(channelsCategory, testChannel);
    });

    it('MM-T4498 should open and handle interactive dialog with select fields (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog selectfields');
        await ensureDialogOpen();
        const engineeringRadioButton = element(by.id('AppFormElement.someradiooptions.radio.engineering.button'));
        await expect(engineeringRadioButton).toExist();
        await engineeringRadioButton.tap();
        const selectDropdownButton = element(by.id('AppFormElement.someoptionselector.select.button'));
        await expect(selectDropdownButton).toExist();
        await selectDropdownButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await expect(element(by.text('Option2'))).toExist();
        await element(by.text('Option2')).tap();
        await waitForDialogSelectorButton('AppFormElement.someuserselector.select.button');
        const userSelectorButton = element(by.id('AppFormElement.someuserselector.select.button'));
        await userSelectorButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await selectUser(testUser);
        const channelSelectorButton = element(by.id('AppFormElement.somechannelselector.select.button'));

        // 1s bridge-idle waitFor fails on Android after IntegrationSelector dismissal animation.
        await waitForDialogSelectorButton('AppFormElement.somechannelselector.select.button');
        await channelSelectorButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await selectChannel(testChannel);
        await wait(300);
        await InteractiveDialogScreen.submit();
        await ensureDialogClosed();
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        await ChannelScreen.hasPostMessage(post.id, 'Dialog Submitted:');
    });

    it('MM-T4499 should handle required select field validation (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog selectfields');
        await ensureDialogOpen();
        await InteractiveDialogScreen.submit();
        await wait(300);
        await ensureDialogOpen();
        const engineeringRadioButton = element(by.id('AppFormElement.someradiooptions.radio.engineering.button'));
        await expect(engineeringRadioButton).toExist();
        await engineeringRadioButton.tap();
        const selectDropdownButton = element(by.id('AppFormElement.someoptionselector.select.button'));
        await expect(selectDropdownButton).toExist();
        await selectDropdownButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await expect(element(by.text('Option1'))).toExist();
        await element(by.text('Option1')).tap();
        await waitForDialogSelectorButton('AppFormElement.someuserselector.select.button');
        const userSelectorButton = element(by.id('AppFormElement.someuserselector.select.button'));
        await userSelectorButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await selectUser(testUser);
        await wait(300);
        await InteractiveDialogScreen.submit();
        await ensureDialogClosed();
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        await ChannelScreen.hasPostMessage(post.id, 'Dialog Submitted:');
    });

    it('MM-T4500 should handle different selector types (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog selectfields');
        await ensureDialogOpen();
        const engineeringRadioButton = element(by.id('AppFormElement.someradiooptions.radio.engineering.button'));
        await expect(engineeringRadioButton).toExist();
        await engineeringRadioButton.tap();
        const selectDropdownButton = element(by.id('AppFormElement.someoptionselector.select.button'));
        await expect(selectDropdownButton).toExist();
        await selectDropdownButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await expect(element(by.text('Option2'))).toExist();
        await element(by.text('Option2')).tap();
        await waitForDialogSelectorButton('AppFormElement.someuserselector.select.button');
        const userSelectorButton = element(by.id('AppFormElement.someuserselector.select.button'));
        await userSelectorButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await selectUser(testUser);
        const channelSelectorButton = element(by.id('AppFormElement.somechannelselector.select.button'));

        // 1s bridge-idle waitFor fails on Android after IntegrationSelector dismissal animation.
        await waitForDialogSelectorButton('AppFormElement.somechannelselector.select.button');
        await channelSelectorButton.tap();
        await IntegrationSelectorScreen.toBeVisible();
        await selectChannel(testChannel);
        await wait(300);
        await InteractiveDialogScreen.submit();
        await ensureDialogClosed();
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        await ChannelScreen.hasPostMessage(post.id, 'Dialog Submitted:');
    });
});
