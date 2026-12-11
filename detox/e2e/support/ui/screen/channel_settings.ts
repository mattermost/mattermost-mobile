// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {
    Alert,
} from '@support/ui/component';
import {timeouts, wait, waitForElementToNotExist} from '@support/utils';
import {tapNativeBackButton} from '@support/utils/detoxhelpers';
import {expect, waitFor} from 'detox';

class ChannelSettingsScreen {
    testID = {
        channelSettingsScreen: 'channel_settings.screen',
        closeButton: 'navigation.header.back',
        scrollView: 'channel_settings.scroll_view',
        channelInfoOption: 'channel_settings.channel_info.option',
        configurationOption: 'channel_settings.configuration.option',
        convertPrivateOption: 'channel_settings.convert_private.option',
        archiveChannelOption: 'channel_settings.archive_channel.option',
        unarchiveChannelOption: 'channel_settings.unarchive_channel.option',
        shareWithConnectedWorkspacesOption: 'channel_settings.share_with_connected_workspaces.option',
        convertGmToChannelOption: 'channel_settings.convert_gm_to_channel.option',
    };

    channelSettingsScreen = element(by.id(this.testID.channelSettingsScreen));
    closeButton = element(by.id(this.testID.closeButton));
    scrollView = element(by.id(this.testID.scrollView));
    channelInfoOption = element(by.id(this.testID.channelInfoOption));
    configurationOption = element(by.id(this.testID.configurationOption));
    convertPrivateOption = element(by.id(this.testID.convertPrivateOption));
    archiveChannelOption = element(by.id(this.testID.archiveChannelOption));
    unarchiveChannelOption = element(by.id(this.testID.unarchiveChannelOption));
    shareWithConnectedWorkspacesOption = element(by.id(this.testID.shareWithConnectedWorkspacesOption));
    convertGmToChannelOption = element(by.id(this.testID.convertGmToChannelOption));

    toBeVisible = async () => {
        await waitFor(this.channelSettingsScreen).toExist().withTimeout(timeouts.TEN_SEC);

        return this.channelSettingsScreen;
    };

    close = async () => {
        // Use platform-native back chevron: Android via 'Navigate up' label,
        // iOS via 'Back' label. The custom NavigationHeader testID does not
        // exist on this screen (expo-router native stack with getHeaderOptions).
        await tapNativeBackButton();
        await waitFor(this.channelSettingsScreen).not.toBeVisible().withTimeout(timeouts.TEN_SEC);
    };

    openConfiguration = async () => {
        await waitFor(this.configurationOption).toBeVisible().whileElement(by.id(this.testID.scrollView)).scroll(50, 'down');
        await this.configurationOption.tap({x: 1, y: 1});
    };

    archiveChannel = async (alertArchiveChannelTitle: Detox.NativeElement, {confirm = true} = {}) => {
        await waitFor(this.archiveChannelOption).toBeVisible().whileElement(by.id(this.testID.scrollView)).scroll(50, 'down');
        await this.archiveChannelOption.tap({x: 1, y: 1});
        const {
            noButton,
            yesButton,
        } = Alert;
        await wait(timeouts.TWO_SEC);
        await expect(alertArchiveChannelTitle).toBeVisible();
        await expect(noButton).toBeVisible();
        await expect(yesButton).toBeVisible();
        if (confirm) {
            await yesButton.tap();

            // Wait for the alert to be fully dismissed before proceeding — a fixed sleep
            // is insufficient on slow iOS CI runners where the dismiss animation can take
            // longer, leaving the dimming view blocking subsequent taps.
            await waitFor(alertArchiveChannelTitle).not.toExist().withTimeout(timeouts.TEN_SEC);

            try {
                await waitForElementToNotExist(this.channelSettingsScreen, timeouts.TEN_SEC);
            } catch (screenStillUp) {
                // A failed archive swaps the confirmation for an error alert, which satisfies the
                // wait above and leaves the settings screen up. Name the alert, not the screen.
                try {
                    await waitFor(Alert.invalidServerResponse).toExist().withTimeout(timeouts.TWO_SEC);
                } catch {
                    throw screenStillUp;
                }

                // Report the alert, not a cause: alertErrorWithFallback shows this text whenever
                // the error carries no message of its own.
                throw new Error(
                    'archive channel failed: the app showed "Received invalid response from the ' +
                    'server." and stayed on the channel settings screen',
                );
            }
        } else {
            await noButton.tap();
            await waitFor(alertArchiveChannelTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
            await expect(this.channelSettingsScreen).toExist();
        }
    };

    archivePrivateChannel = async ({confirm = true} = {}) => {
        await this.archiveChannel(Alert.archivePrivateChannelTitle, {confirm});
    };

    archivePublicChannel = async ({confirm = true} = {}) => {
        await this.archiveChannel(Alert.archivePublicChannelTitle, {confirm});
    };

    tapConvertPrivateOption = async () => {
        await this.scrollView.tap({x: 1, y: 1});

        // Scroll down to reveal the convert option. The scroll can fail with
        // "Unable to scroll" if the settings content is short enough to fit
        // without scrolling (e.g. newly created channel with no custom settings).
        try {
            await this.scrollView.scroll(100, 'down');
        } catch { /* content may already fit without scrolling */ }
        await waitFor(this.convertPrivateOption).toBeVisible().whileElement(by.id(this.testID.scrollView)).scroll(50, 'down');
        await this.convertPrivateOption.tap({x: 1, y: 1});
    };

    convertToPrivateChannel = async (channelDisplayName: string, {confirm = true} = {}) => {
        await this.tapConvertPrivateOption();
        const {
            channelNowPrivateTitle,
            convertToPrivateChannelTitle,
            noButton2,
            okButton,
            yesButton2,
        } = Alert;
        const convertTitle = convertToPrivateChannelTitle(channelDisplayName);
        await expect(convertTitle).toBeVisible();
        await expect(noButton2).toBeVisible();
        await expect(yesButton2).toBeVisible();
        if (confirm) {
            await yesButton2.tap();

            // Wait for the first alert to dismiss and the "now private" confirmation to appear
            await waitFor(convertTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
            const nowPrivateTitle = channelNowPrivateTitle(channelDisplayName);
            await expect(nowPrivateTitle).toBeVisible();
            await okButton.tap();

            // Wait for the confirmation alert to be fully dismissed before proceeding — a fixed
            // sleep is insufficient on slow iOS CI runners where the UIAlertController dimming
            // view can block subsequent taps on the channel list header plus button.
            await waitFor(nowPrivateTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
            await expect(this.channelSettingsScreen).toExist();
        } else {
            await noButton2.tap();
            await waitFor(convertTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
            await expect(this.channelSettingsScreen).toExist();
        }
    };

    confirmUnarchive = async (alertUnarchiveChannelTitle: Detox.NativeElement) => {
        const {noButton, yesButton} = Alert;
        await expect(alertUnarchiveChannelTitle).toBeVisible();
        await expect(noButton).toBeVisible();
        await expect(yesButton).toBeVisible();
        await yesButton.tap();
        await waitFor(alertUnarchiveChannelTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
    };

    tapConvertGmToChannelOption = async () => {
        await waitFor(this.convertGmToChannelOption).toBeVisible().whileElement(by.id(this.testID.scrollView)).scroll(50, 'down');
        await this.convertGmToChannelOption.tap({x: 1, y: 1});
    };

    tapUnarchiveOption = async () => {
        await waitFor(this.unarchiveChannelOption).toBeVisible().whileElement(by.id(this.testID.scrollView)).scroll(50, 'down');
        await wait(timeouts.TWO_SEC);
        await this.unarchiveChannelOption.tap({x: 1, y: 1});
    };

    // Restore can fail with a transient offline blip (-1009). Settings stay up and
    // alertErrorWithFallback shows "Received invalid response from the server."
    // Retry once the way a user would; do not treat settings remaining as success.
    retryUnarchiveOnceIfRestoreFailed = async (alertUnarchiveChannelTitle: Detox.NativeElement) => {
        try {
            await waitForElementToNotExist(this.channelSettingsScreen, timeouts.TEN_SEC);
            return;
        } catch {
            // Settings still open — look for the restore error alert.
        }

        try {
            await waitFor(Alert.invalidServerResponse).toBeVisible().withTimeout(timeouts.TWO_SEC);
        } catch {
            await waitForElementToNotExist(this.channelSettingsScreen, timeouts.TEN_SEC);
            return;
        }

        await Alert.okButton.tap();
        await waitFor(Alert.invalidServerResponse).not.toExist().withTimeout(timeouts.TEN_SEC);

        await this.tapUnarchiveOption();
        await this.confirmUnarchive(alertUnarchiveChannelTitle);
        await waitForElementToNotExist(this.channelSettingsScreen, timeouts.TEN_SEC);
    };

    unarchiveChannel = async (alertUnarchiveChannelTitle: Detox.NativeElement, {confirm = true} = {}) => {
        await this.tapUnarchiveOption();
        const {noButton} = Alert;
        if (confirm) {
            await this.confirmUnarchive(alertUnarchiveChannelTitle);
            await this.retryUnarchiveOnceIfRestoreFailed(alertUnarchiveChannelTitle);
        } else {
            await expect(alertUnarchiveChannelTitle).toBeVisible();
            await expect(noButton).toBeVisible();
            await noButton.tap();
            await waitFor(alertUnarchiveChannelTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
            await expect(this.channelSettingsScreen).toExist();
        }
    };

    unarchivePrivateChannel = async ({confirm = true} = {}) => {
        await this.unarchiveChannel(Alert.unarchivePrivateChannelTitle, {confirm});
    };

    unarchivePublicChannel = async ({confirm = true} = {}) => {
        await this.unarchiveChannel(Alert.unarchivePublicChannelTitle, {confirm});
    };
}

const channelSettingsScreen = new ChannelSettingsScreen();
export default channelSettingsScreen;
