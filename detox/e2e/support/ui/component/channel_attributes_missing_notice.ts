// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {timeouts} from '@support/utils';
import {waitFor} from 'detox';

// testIDs are defined in app/components/channel_attributes_missing_notice/channel_attributes_missing_notice.tsx

class ChannelAttributesMissingNotice {
    testID = {
        notice: 'channel.missing_attributes_notice',
        addValuesButton: 'channel.missing_attributes_notice.add_values.button',
    };

    notice = element(by.id(this.testID.notice));
    addValuesButton = element(by.id(this.testID.addValuesButton));

    toBeVisible = async () => {
        await waitFor(this.notice).toBeVisible().withTimeout(timeouts.TEN_SEC);
        return this.notice;
    };

    toNotExist = async () => {
        await waitFor(this.notice).not.toExist().withTimeout(timeouts.TEN_SEC);
    };

    tapAddValues = async () => {
        await waitFor(this.addValuesButton).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await this.addValuesButton.tap();
    };
}

const channelAttributesMissingNotice = new ChannelAttributesMissingNotice();
export default channelAttributesMissingNotice;
