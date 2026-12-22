// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q} from '@nozbe/watermelondb';
import {of as of$, switchMap} from 'rxjs';

import {MM_TABLES} from '@constants/database';
import DatabaseManager from '@database/manager';
import {getAllServers} from '@queries/app/servers';
import {getMyChannel} from '@queries/servers/channel';
import {getFullErrorMessage} from '@utils/errors';
import {logWarning} from '@utils/log';

import type ChannelModel from '@typings/database/models/servers/channel';

const {SERVER: {CHANNEL}} = MM_TABLES;

export const recordShareDestination = async (serverUrl: string, channelId: string) => {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await database.write(async () => {
            const member = await getMyChannel(database, channelId);
            const now = Date.now();
            if (!member || member.lastViewedAt >= now) {
                return;
            }

            await member.update((m) => {
                m.lastViewedAt = now;
            });
        });
    } catch (error) {
        // A failure to update Recent must not prevent the share.
        logWarning('recordShareDestination failed', getFullErrorMessage(error));
    }
};

export const queryHasChannels = (serverUrl: string) => {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        return database.get<ChannelModel>(CHANNEL).query(
            Q.unsafeSqlQuery('SELECT DISTINCT c.* FROM Channel c \
            INNER JOIN MyChannel my ON c.id=my.id AND c.delete_at = 0 \
            INNER JOIN Team t ON c.team_id=t.id',
            ),
        );
    } catch (e) {
        return undefined;
    }
};

export const getServerHasChannels = async (serverUrl: string) => {
    const channelsCount = await queryHasChannels(serverUrl)?.fetch();
    return (channelsCount?.length ?? 0) > 0;
};

export const observeServerHasChannels = (serverUrl: string) => {
    return queryHasChannels(serverUrl)?.observe().pipe(
        switchMap((channels) => of$(channels.length > 0)),
    ) || of$(false);
};

export const hasChannels = async () => {
    try {
        const servers = await getAllServers();
        const activeSrvers = servers.filter((s) => s.identifier && s.lastActiveAt && s.persistenceFlag !== 'zero-persistence');
        const promises: Array<Promise<boolean>> = [];
        for (const active of activeSrvers) {
            promises.push(getServerHasChannels(active.url));
        }
        const result = await Promise.all(promises);
        return result.some((r) => r);
    } catch {
        return false;
    }
};

export const allActiveServersZeroPersistence = async () => {
    try {
        const servers = await getAllServers();
        const activeServers = servers.filter((s) => s.identifier && s.lastActiveAt);
        return activeServers.length > 0 && activeServers.every((s) => s.persistenceFlag === 'zero-persistence');
    } catch {
        return false;
    }
};
