// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {of as of$} from 'rxjs';
import {switchMap} from 'rxjs/operators';

import {RenderPermissionAction} from '@constants/access_control';
import {withServerUrl} from '@context/server';
import {observeChannel} from '@queries/servers/channel';
import {observeChannelActionDenied} from '@queries/servers/render_permissions';
import {observeCanManageChannelMembers} from '@queries/servers/role';
import {observeCurrentUser} from '@queries/servers/user';

import ChannelActions from './channel_actions';

import type {WithDatabaseArgs} from '@typings/database/database';

type OwnProps = WithDatabaseArgs & {
    channelId: string;
    serverUrl: string;
}

const enhanced = withObservables(['channelId'], ({channelId, database, serverUrl}: OwnProps) => {
    const channelType = observeChannel(database, channelId).pipe(
        switchMap((c) => of$(c?.type)),
    );

    const canManageMembers = observeCurrentUser(database).pipe(
        switchMap((u) => (u ? observeCanManageChannelMembers(database, channelId, u) : of$(false))),
    );
    return {
        channelType,
        canManageMembers,
        writeDenied: observeChannelActionDenied(database, serverUrl, channelId, RenderPermissionAction.ChannelWriteAccess),
    };
});

export default withDatabase(withServerUrl(enhanced(ChannelActions)));
