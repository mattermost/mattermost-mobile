// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {of as of$} from 'rxjs';
import {map, switchMap} from 'rxjs/operators';

import DatabaseManager from '@database/manager';
import {queryChannelsById} from '@queries/servers/channel';
import {observeAccessedFiles} from '@queries/servers/file';
import {queryPostsById} from '@queries/servers/post';
import {observeCanDownloadFiles, observeEnableSecureFilePreview} from '@queries/servers/security';
import {observeConfigBooleanValue} from '@queries/servers/system';
import {toDownloadedFileInfos} from '@utils/downloaded_files';

import DownloadedFiles from './downloaded_files';

import type {Database} from '@nozbe/watermelondb';
import type {WithDatabaseArgs} from '@typings/database/database';
import type ChannelModel from '@typings/database/models/servers/channel';
import type FileModel from '@typings/database/models/servers/file';

const observeFileInfos = (database: Database, files: FileModel[]) => {
    const serverUrl = DatabaseManager.getServerUrlForDatabase(database);
    if (!serverUrl || !files.length) {
        return of$<FileInfo[]>([]);
    }
    const postIds = [...new Set(files.map((file) => file.postId))];
    return queryPostsById(database, postIds).observe().pipe(
        map((posts) => toDownloadedFileInfos(serverUrl, files, posts)),
    );
};

const observeFileChannels = (database: Database, fileInfos: FileInfo[]) => {
    const channelIds = [...new Set(fileInfos.flatMap((info) => (info.channel_id ? [info.channel_id] : [])))];
    if (!channelIds.length) {
        return of$<ChannelModel[]>([]);
    }
    return queryChannelsById(database, channelIds).observe();
};

const enhance = withObservables([], ({database}: WithDatabaseArgs) => {
    const fileInfos = observeAccessedFiles(database).pipe(
        switchMap((files) => observeFileInfos(database, files)),
    );

    return {
        canDownloadFiles: observeCanDownloadFiles(database),
        enableSecureFilePreview: observeEnableSecureFilePreview(database),
        fileChannels: fileInfos.pipe(switchMap((infos) => observeFileChannels(database, infos))),
        fileInfos,
        publicLinkEnabled: observeConfigBooleanValue(database, 'EnablePublicLink'),
    };
});

export default withDatabase(enhance(DownloadedFiles));
