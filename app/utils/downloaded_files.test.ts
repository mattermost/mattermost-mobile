// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import TestHelper from '@test/test_helper';
import {fileExists, getLocalFilePathFromFile, isCacheFilePath} from '@utils/file';

import {isDownloadsCommand, toDownloadedFileInfos} from './downloaded_files';

jest.mock('@utils/file', () => ({
    ...jest.requireActual('@utils/file'),
    fileExists: jest.fn(),
    getLocalFilePathFromFile: jest.fn(),
    isCacheFilePath: jest.fn(),
}));

const serverUrl = 'https://server.com';

describe('isDownloadsCommand', () => {
    it('should match the command regardless of case, surrounding spaces and arguments', () => {
        expect(isDownloadsCommand('  /Downloads report ')).toBe(true);
    });

    it('should not match other commands that share a prefix', () => {
        expect(isDownloadsCommand('/download')).toBe(false);
        expect(isDownloadsCommand('/downloadsx')).toBe(false);
    });
});

describe('toDownloadedFileInfos', () => {
    beforeEach(() => {
        jest.mocked(isCacheFilePath).mockReturnValue(true);
        jest.mocked(fileExists).mockReturnValue(true);
        jest.mocked(getLocalFilePathFromFile).mockReturnValue('file:///new-container/cache/a.pdf');
    });

    it('should include the post channel and use the last access time as the card date', () => {
        const post = TestHelper.fakePostModel({id: 'post1', channelId: 'channel1', userId: 'user1'});
        const file = TestHelper.fakeFileModel({id: 'file1', postId: 'post1', lastAccessedAt: 500, localPath: '/cache/a.pdf'});
        file.toFileInfo = (authorId: string) => ({id: 'file1', user_id: authorId, post_id: 'post1', localPath: '/cache/a.pdf'} as FileInfo);

        const infos = toDownloadedFileInfos(serverUrl, [file], [post]);

        expect(infos).toEqual([{id: 'file1', user_id: 'user1', post_id: 'post1', localPath: '/cache/a.pdf', channel_id: 'channel1', create_at: 500}]);
    });

    it('should fall back to the standard cache path when the stored path no longer exists', () => {
        const post = TestHelper.fakePostModel({id: 'post1'});
        const file = TestHelper.fakeFileModel({postId: 'post1', localPath: 'file:///old-container/cache/a.pdf'});
        jest.mocked(fileExists).mockImplementation((path) => path === 'file:///new-container/cache/a.pdf');

        const infos = toDownloadedFileInfos(serverUrl, [file], [post]);

        expect(infos).toHaveLength(1);
        expect(infos[0].localPath).toBe('file:///new-container/cache/a.pdf');
    });

    it('should leave out files that are only outside the app cache, such as a picked upload', () => {
        const post = TestHelper.fakePostModel({id: 'post1'});
        const upload = TestHelper.fakeFileModel({postId: 'post1', localPath: '/tmp/picker/a.jpg'});
        jest.mocked(isCacheFilePath).mockReturnValue(false);
        jest.mocked(fileExists).mockImplementation((path) => path === '/tmp/picker/a.jpg');

        expect(toDownloadedFileInfos(serverUrl, [upload], [post])).toHaveLength(0);
    });

    it('should skip files whose post is not stored or whose bytes are gone', () => {
        const post = TestHelper.fakePostModel({id: 'post1'});
        const orphan = TestHelper.fakeFileModel({postId: 'missing', localPath: '/cache/orphan.pdf'});
        const deleted = TestHelper.fakeFileModel({postId: 'post1', localPath: '/cache/deleted.pdf'});
        jest.mocked(fileExists).mockImplementation((path) => path === '/cache/orphan.pdf');

        expect(toDownloadedFileInfos(serverUrl, [orphan, deleted], [post])).toHaveLength(0);
    });

    it('should not throw on a file name with a stray percent sign', () => {
        const post = TestHelper.fakePostModel({id: 'post1'});
        const file = TestHelper.fakeFileModel({postId: 'post1', localPath: '/cache/50% report.pdf'});

        expect(() => toDownloadedFileInfos(serverUrl, [file], [post])).not.toThrow();
    });
});
