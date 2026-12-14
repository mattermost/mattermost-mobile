// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {of as of$} from 'rxjs';
import {switchMap} from 'rxjs/operators';

import {observeChannel} from '@queries/servers/channel';
import {observeRequiredAttributesToAskForChannel} from '@queries/servers/channel_attributes';
import {observeCanViewArchivedChannels} from '@queries/servers/system';

import Archive from './archive';

import type {WithDatabaseArgs} from '@typings/database/database';

type Props = WithDatabaseArgs & {
    channelId: string;
}

const enhanced = withObservables(['channelId'], ({channelId, database}: Props) => {
    const channel = observeChannel(database, channelId);
    const canViewArchivedChannels = observeCanViewArchivedChannels(database);

    return {
        canViewArchivedChannels,
        displayName: channel.pipe(switchMap((c) => of$(c?.displayName))),
        requiredToAsk: observeRequiredAttributesToAskForChannel(database, channelId),
    };
});

export default withDatabase(enhanced(Archive));
