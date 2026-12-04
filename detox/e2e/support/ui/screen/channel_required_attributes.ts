// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {timeouts} from '@support/utils';
import {by, element, waitFor} from 'detox';

// testIDs are defined in app/screens/channel_required_attributes/channel_required_attributes.tsx.
// The attribute rows are the shared form's; drive them through ChannelAttributeForm.
class ChannelRequiredAttributesScreen {
    testID = {
        screen: 'channel_required_attributes.screen',
        description: 'channel_required_attributes.description',
        flaggedNotice: 'channel_required_attributes.flagged_notice',
        blockedText: 'channel_required_attributes.blocked_text',
        confirmButton: 'channel_required_attributes.confirm.button',
        errorText: 'channel_required_attributes.error_text',
    };

    screen = element(by.id(this.testID.screen));
    description = element(by.id(this.testID.description));
    flaggedNotice = element(by.id(this.testID.flaggedNotice));
    blockedText = element(by.id(this.testID.blockedText));
    confirmButton = element(by.id(this.testID.confirmButton));
    errorText = element(by.id(this.testID.errorText));

    toBeVisible = async () => {
        await waitFor(this.screen).toExist().withTimeout(timeouts.TEN_SEC);

        return this.screen;
    };

    expectConfirmEnabled = async (enabled: boolean) => {
        await waitFor(this.confirmButton).toExist().withTimeout(timeouts.TEN_SEC);
        const attributes = await this.confirmButton.getAttributes() as {enabled?: boolean};
        if (attributes.enabled !== enabled) {
            throw new Error(`Expected the confirm button to be ${enabled ? 'enabled' : 'disabled'}`);
        }
    };
}

const channelRequiredAttributesScreen = new ChannelRequiredAttributesScreen();
export default channelRequiredAttributesScreen;
