// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {defineMessages, type IntlShape} from 'react-intl';

import {Screens} from '@constants';
import {navigateToScreen} from '@screens/navigation';
import {fileExists, getLocalFilePathFromFile, isCacheFilePath} from '@utils/file';
import {safeDecodeURIComponent} from '@utils/url';

import type FileModel from '@typings/database/models/servers/file';
import type PostModel from '@typings/database/models/servers/post';

export const DOWNLOADS_COMMAND_TRIGGER = 'downloads';

const messages = defineMessages({
    commandDescription: {
        id: 'mobile.downloaded_files.command_description',
        defaultMessage: 'Open files you have opened or saved on this device',
    },
});

export const isDownloadsCommand = (value: string) => {
    const [command] = value.trim().split(/\s+/);
    return command.toLowerCase() === `/${DOWNLOADS_COMMAND_TRIGGER}`;
};

export const getDownloadsCommandSuggestion = (intl: IntlShape): AutocompleteSuggestion => ({
    Complete: DOWNLOADS_COMMAND_TRIGGER,
    Suggestion: `/${DOWNLOADS_COMMAND_TRIGGER}`,
    Hint: '',
    Description: intl.formatMessage(messages.commandDescription),
    IconData: '',
});

export const openDownloadedFiles = () => {
    return navigateToScreen(Screens.DOWNLOADED_FILES);
};

// iOS moves the app container on reinstall or update, so a stored absolute path can go stale
// while the file is still in the cache at its standard location
const getCachedFilePath = (serverUrl: string, file: FileModel) => {
    if (file.localPath && isCacheFilePath(file.localPath) && fileExists(safeDecodeURIComponent(file.localPath))) {
        return file.localPath;
    }

    try {
        const cachePath = getLocalFilePathFromFile(serverUrl, file);
        return fileExists(cachePath) ? cachePath : undefined;
    } catch {
        return undefined;
    }
};

export const toDownloadedFileInfos = (serverUrl: string, files: FileModel[], posts: PostModel[]) => {
    const postsById = new Map(posts.map((post) => [post.id, post]));

    return files.reduce<FileInfo[]>((infos, file) => {
        const post = postsById.get(file.postId);
        const localPath = post && getCachedFilePath(serverUrl, file);
        if (!post || !localPath) {
            return infos;
        }

        infos.push({
            ...file.toFileInfo(post.userId),
            localPath,
            channel_id: post.channelId,

            // File cards are ordered and dated by create_at, so this list shows when each file was last opened
            create_at: file.lastAccessedAt,
        });
        return infos;
    }, []);
};
