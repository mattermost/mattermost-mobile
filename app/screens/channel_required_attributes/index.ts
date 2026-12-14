// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';

import {observeChannel} from '@queries/servers/channel';
import {observeRequiredAttributesToAskForChannel} from '@queries/servers/channel_attributes';

import ChannelRequiredAttributes from './channel_required_attributes';

import type {WithDatabaseArgs} from '@typings/database/database';

type Props = WithDatabaseArgs & {
    channelId: string;
}

const enhanced = withObservables(['channelId'], ({channelId, database}: Props) => ({
    channel: observeChannel(database, channelId),
    requiredToAsk: observeRequiredAttributesToAskForChannel(database, channelId),
}));

export default withDatabase(enhanced(ChannelRequiredAttributes));
