// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import React from 'react';

import {observeFixableMissingChannelAttributes} from '@queries/servers/channel_attributes';

import ChannelAttributesMissingNotice from './channel_attributes_missing_notice';

import type {WithDatabaseArgs} from '@typings/database/database';
import type {ChannelAttributeField} from '@utils/channel_attributes';

type OwnProps = {
    channelId: string;
    groupCallsAllowed: boolean;
    top: number;
    onHeightChange: (height: number) => void;
};

type Props = OwnProps & {
    fields: ChannelAttributeField[];
};

// Only the observer knows whether anything is missing, so the mount check lives here.
export const MissingNoticeGate = ({fields, ...props}: Props) => {
    if (fields.length === 0) {
        return null;
    }

    return (
        <ChannelAttributesMissingNotice
            {...props}
            fields={fields}
        />
    );
};

const enhanced = withObservables(['channelId'], ({channelId, database}: OwnProps & WithDatabaseArgs) => ({
    fields: observeFixableMissingChannelAttributes(database, channelId),
}));

export default withDatabase(enhanced(React.memo(MissingNoticeGate)));
