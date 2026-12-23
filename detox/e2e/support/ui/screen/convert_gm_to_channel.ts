// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {ChannelInfoScreen, ChannelSettingsScreen} from '@support/ui/screen';
import {timeouts, wait} from '@support/utils';
import {by, element, expect, waitFor} from 'detox';

// testIDs are defined in app/screens/convert_gm_to_channel/. The name input's
// "gonvert" typo is the app's real testID. The attribute rows are the shared
// form's; drive them through ChannelAttributeForm.
class ConvertGmToChannelScreen {
    testID = {
        screen: 'convert_gm_to_channel.screen',
        nameInput: 'gonvert_gm_to_channel.channel_display_name.input',
        convertButton: 'convert_gm_to_channel.convert.button',
        errorText: 'convert_gm_to_channel.error_text',
        blockedText: 'convert_gm_to_channel.blocked_text',
    };

    screen = element(by.id(this.testID.screen));
    nameInput = element(by.id(this.testID.nameInput));
    convertButton = element(by.id(this.testID.convertButton));
    errorText = element(by.id(this.testID.errorText));
    blockedText = element(by.id(this.testID.blockedText));

    // The form renders once the common teams and members are fetched.
    toBeVisible = async () => {
        await waitFor(this.screen).toExist().withTimeout(timeouts.HALF_MIN);

        return this.screen;
    };

    // From an open group message: Channel Info, then Channel Settings, then Convert to a Private Channel.
    open = async () => {
        await ChannelInfoScreen.open();
        await ChannelInfoScreen.openChannelSettings();
        await ChannelSettingsScreen.toBeVisible();
        await ChannelSettingsScreen.tapConvertGmToChannelOption();

        return this.toBeVisible();
    };

    // Detox's `enabled` attribute does not reflect a disabled Pressable on either platform,
    // so check the behavior instead: tapping Convert keeps the screen open, shows no error,
    // and the server still has a group message. On a slow server the screen can still be up
    // after the wait even though the conversion went through, so the screen checks alone pass.
    expectConvertBlocked = async (getChannelType: () => Promise<string>) => {
        await waitFor(this.convertButton).toExist().withTimeout(timeouts.TEN_SEC);
        await this.convertButton.tap();
        await wait(timeouts.ONE_SEC);
        await expect(this.screen).toExist();
        await expect(this.errorText).not.toExist();

        const type = await getChannelType();
        if (type !== 'G') {
            throw new Error(`Expected Convert to be blocked, but the group message became type ${type}`);
        }
    };
}

const convertGmToChannelScreen = new ConvertGmToChannelScreen();
export default convertGmToChannelScreen;
