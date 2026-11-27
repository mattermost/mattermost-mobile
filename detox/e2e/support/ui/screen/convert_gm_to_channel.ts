// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {ChannelInfoScreen, ChannelSettingsScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {by, element, waitFor} from 'detox';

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

    expectConvertEnabled = async (enabled: boolean) => {
        await waitFor(this.convertButton).toExist().withTimeout(timeouts.TEN_SEC);
        const attributes = await this.convertButton.getAttributes() as {enabled?: boolean};
        if (attributes.enabled !== enabled) {
            throw new Error(`Expected the convert button to be ${enabled ? 'enabled' : 'disabled'}`);
        }
    };
}

const convertGmToChannelScreen = new ConvertGmToChannelScreen();
export default convertGmToChannelScreen;
