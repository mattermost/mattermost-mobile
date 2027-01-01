// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Directory, File, Paths} from 'expo-file-system';
import Permissions from 'react-native-permissions';

import {getIntlShape} from '@utils/general';
import {logError} from '@utils/log';
import {urlSafeBase64Encode} from '@utils/security';

import {
    deleteDownloadedFiles,
    deleteFileCache,
    deleteFileCacheByDir,
    extractFileInfo,
    fileExistsWithSize,
    fileMaxWarning,
    filesLocalPathValidation,
    fileSizeWarning,
    filterFileExtensions,
    getAllFilesInCachesDirectory,
    getAllowedServerMaxFileSize,
    getExtensionFromContentDisposition,
    getExtensionFromMime,
    getFileType,
    getFormattedFileSize,
    getLocalFilePathFromFile,
    getUploadErrorMessage,
    hasWriteStoragePermission,
    isDocument,
    isCacheFilePath,
    isGif,
    isImage,
    isVideo,
    lookupMimeType,
    pathWithPrefix,
    uploadDisabledWarning,
} from './index';

import type {RevokedFile} from '@typings/database/database';
import type FileModel from '@typings/database/models/servers/file';
import type {Asset} from 'react-native-image-picker';

jest.mock('react-native', () => {
    const RN = jest.requireActual('react-native');
    return {
        Platform: {
            ...RN.Platform,
            OS: 'ios',
        },
        Alert: {alert: jest.fn()},
        Linking: {openSettings: jest.fn()},
        NativeModules: {
            ...RN.NativeModules,
            RNUtils: {
                getConstants: () => ({
                    appGroupIdentifier: 'group.mattermost.rnbeta',
                    appGroupSharedDirectory: {
                        sharedDirectory: '',
                        databasePath: '',
                    },
                }),
                addListener: jest.fn(),
                removeListeners: jest.fn(),
                isRunningInSplitView: jest.fn().mockReturnValue({isSplit: false, isTablet: false}),

                getDeliveredNotifications: jest.fn().mockResolvedValue([]),
                removeChannelNotifications: jest.fn().mockImplementation(),
                removeThreadNotifications: jest.fn().mockImplementation(),
                removeServerNotifications: jest.fn().mockImplementation(),
            },
        },
    };
});
jest.mock('react-native-permissions', () => ({
    check: jest.fn(),
    request: jest.fn(),
    RESULTS: {
        GRANTED: 'granted',
        DENIED: 'denied',
        BLOCKED: 'blocked',
    },
    PERMISSIONS: {ANDROID: {WRITE_EXTERNAL_STORAGE: 'WRITE_EXTERNAL_STORAGE'}},
}));
jest.mock('@utils/log', () => ({logError: jest.fn()}));
jest.mock('@utils/mattermost_managed', () => ({
    getIOSAppGroupDetails: () => ({appGroupSharedDirectory: 'appGroupSharedDirectory'}),
    deleteEntitiesFile: jest.fn(),
}));
jest.mock('@utils/security', () => ({urlSafeBase64Encode: (url: string) => btoa(url)}));

describe('Image utils', () => {
    const intl = getIntlShape();
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('filterFileExtensions', () => {
        it('should return correct filter for each type', () => {
            expect(filterFileExtensions('ALL')).toBe('');
            expect(filterFileExtensions('AUDIO')).toEqual(['mp3', 'wav', 'wma', 'm4a', 'flac', 'aac', 'ogg'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions('CODE')).toEqual([
                'as', 'applescript', 'osascript', 'scpt', 'bash', 'sh', 'zsh', 'clj', 'boot', 'cl2', 'cljc', 'cljs',
                'cljs.hl', 'cljscm', 'cljx', 'hic', 'coffee', '_coffee', 'cake', 'cjsx', 'cson', 'iced', 'cpp', 'c', 'cc', 'h', 'c++',
                'h++', 'hpp', 'cs', 'csharp', 'css', 'd', 'di', 'dart', 'delphi', 'dpr', 'dfm', 'pas', 'pascal', 'freepascal', 'lazarus',
                'lpr', 'lfm', 'diff', 'django', 'jinja', 'dockerfile', 'docker', 'erl', 'f90', 'f95', 'fsharp', 'fs', 'gcode', 'nc', 'go',
                'groovy', 'handlebars', 'hbs', 'html.hbs', 'html.handlebars', 'hs', 'hx', 'java', 'jsp', 'js', 'jsx', 'json', 'jl', 'kt',
                'ktm', 'kts', 'less', 'lisp', 'lua', 'mk', 'mak', 'md', 'mkdown', 'mkd', 'matlab', 'm', 'mm', 'objc', 'obj-c', 'ml', 'perl',
                'pl', 'php', 'php3', 'php4', 'php5', 'php6', 'ps', 'ps1', 'pp', 'py', 'gyp', 'r', 'ruby', 'rb', 'gemspec', 'podspec', 'thor',
                'irb', 'rs', 'scala', 'scm', 'sld', 'scss', 'st', 'sql', 'swift', 'ts', 'tex', 'vbnet', 'vb', 'bas', 'vbs', 'v', 'veo', 'xml',
                'html', 'xhtml', 'rss', 'atom', 'xsl', 'plist', 'yaml'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions('DOCUMENTS')).toEqual(['doc', 'docx', 'odt', 'pdf', 'txt', 'rtf'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions('IMAGES')).toEqual(['jpg', 'gif', 'bmp', 'png', 'jpeg', 'tiff', 'tif', 'svg', 'psd', 'xcf'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions('PRESENTATIONS')).toEqual(['ppt', 'pptx', 'odp'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions('SPREADSHEETS')).toEqual(['xls', 'xlsx', 'csv', 'ods'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions('VIDEOS')).toEqual(['mp4', 'avi', 'webm', 'mkv', 'wmv', 'mpg', 'mov', 'flv', 'ogm', 'mpeg'].map((e) => `ext:${e}`).join(' '));
            expect(filterFileExtensions()).toBe('');
        });
    });

    describe('deleteFileCache', () => {
        it('should delete file cache', () => {
            deleteFileCache('http://server.com');
            expect(jest.mocked(Directory).mock.instances.length).toBeGreaterThan(0);
        });
    });

    describe('deleteFileCacheByDir', () => {
        it('should delete file cache by dir', () => {
            deleteFileCacheByDir('someDir');
            expect(jest.mocked(Directory).mock.instances.length).toBeGreaterThan(0);
        });
    });

    describe('deleteDownloadedFiles', () => {
        it('should remove both the recorded path and the default download path', () => {
            // Opening a document downloads it to the default path without recording it on the row.
            jest.mocked(File).mockClear();
            const file: RevokedFile = {id: 'fileid', name: 'doc.pdf', extension: 'pdf', mime_type: 'application/pdf', localPath: '/data/my%20doc.pdf'};

            deleteDownloadedFiles('http://server.com', [file]);

            const uris = jest.mocked(File).mock.calls.map(([uri]) => uri);
            expect(uris).toEqual(['file:///data/my doc.pdf', pathWithPrefix('file://', getLocalFilePathFromFile('http://server.com', file))]);
            for (const result of jest.mocked(File).mock.results) {
                expect(result.value.delete).toHaveBeenCalled();
            }
        });
    });

    describe('lookupMimeType', () => {
        it('should return correct mime type', () => {
            expect(lookupMimeType('file.txt')).toBe('text/plain');
            expect(lookupMimeType('file.jpg')).toBe('image/jpeg');
            expect(lookupMimeType('file.era')).toBe('application/octet-stream');
        });
    });

    describe('getExtensionFromMime', () => {
        it('should return correct extension from mime type', () => {
            expect(getExtensionFromMime('application/json')).toBe('json');
            expect(getExtensionFromMime('image/png')).toBe('png');
            expect(getExtensionFromMime('video/mp4')).toBe('mp4');
        });
    });

    describe('getExtensionFromContentDisposition', () => {
        it('should return correct extension from content disposition', () => {
            expect(getExtensionFromContentDisposition('inline;filename="file.txt";')).toBe('txt');
            expect(getExtensionFromContentDisposition('inline;filename="file.jpg";')).toBe('jpg');
            expect(getExtensionFromContentDisposition('inline;')).toBe(null);
        });
    });

    describe('getAllowedServerMaxFileSize', () => {
        it('should return correct max file size', () => {
            expect(getAllowedServerMaxFileSize({MaxFileSize: '10485760'} as ClientConfig)).toBe(10485760);
            expect(getAllowedServerMaxFileSize({MaxFileSize: '10485a60'} as ClientConfig)).toBe(10485);
            expect(getAllowedServerMaxFileSize({MaxFileSize: ''} as ClientConfig)).toBe(50 * 1024 * 1024);
        });
    });

    describe('isGif', () => {
        it('should correctly identify gif files', () => {
            expect(isGif({name: 'file.gif', mimeType: 'image/gif'} as unknown as FileInfo)).toBe(true);
            expect(isGif({name: 'file.png', mimeType: 'image/gif'} as unknown as FileInfo)).toBe(true);
            expect(isGif({name: 'file.png', mimeType: 'image/png'} as unknown as FileInfo)).toBe(false);
            expect(isGif()).toBe(false);
        });
    });

    describe('isImage', () => {
        it('should correctly identify image files', () => {
            expect(isImage({name: 'file.png', mimeType: 'image/png'} as unknown as FileInfo)).toBe(true);
            expect(isImage({name: 'file.jpg', mimeType: 'image/jpeg'} as unknown as FileInfo)).toBe(true);
            expect(isImage({name: 'file.png', mimeType: 'text/plain'} as unknown as FileInfo)).toBe(false);
            expect(isImage({name: 'file.png', extension: '.png'} as unknown as FileInfo)).toBe(true);
            expect(isImage({name: 'file.png'} as unknown as FileInfo)).toBe(true);
        });

        it('should return false for a file with no name and no extension', () => {
            expect(isImage({mime_type: 'image/jpg', localPath: 'file:///draft.jpg'} as unknown as FileInfo)).toBe(false);
        });
    });

    describe('isDocument', () => {
        it('should correctly identify document files', () => {
            expect(isDocument({name: 'file.pdf', mimeType: 'application/pdf'} as unknown as FileInfo)).toBe(true);
            expect(isDocument({name: 'file.doc', mimeType: 'application/vnd.apple.pages'} as unknown as FileInfo)).toBe(true);
            expect(isDocument({name: 'file.mp4', mimeType: 'video/mp4'} as unknown as FileInfo)).toBe(false);
            expect(isDocument({name: 'file.doc', mimeType: 'application/msword'} as unknown as FileInfo)).toBe(true);
        });
    });

    describe('isVideo', () => {
        it('should correctly identify video files', () => {
            expect(isVideo({name: 'file.mp4', mimeType: 'video/mp4'} as unknown as FileInfo)).toBe(true);
            expect(isVideo({name: 'file.mov', mimeType: 'video/quicktime'} as unknown as FileInfo)).toBe(true);
            expect(isVideo({name: 'file.mkv', mimeType: 'video/x-matroska'} as unknown as FileInfo)).toBe(false);
        });
    });

    describe('getFormattedFileSize', () => {
        it('should return correct formatted file size', () => {
            expect(getFormattedFileSize(102)).toBe('102 B');
            expect(getFormattedFileSize(1024)).toBe('1024 B');
            expect(getFormattedFileSize(1025)).toBe('1 KB');
            expect(getFormattedFileSize(10 * 1024 * 1024)).toBe('10 MB');
            expect(getFormattedFileSize(10 * 1024 * 1024 * 1024)).toBe('10 GB');
            expect(getFormattedFileSize(10 * 1024 * 1024 * 1024 * 1024)).toBe('10 TB');
        });
    });

    describe('getFileType', () => {
        it('should return correct file type', () => {
            expect(getFileType({extension: 'png'} as unknown as FileInfo)).toBe('image');
            expect(getFileType({extension: 'mp4'} as unknown as FileInfo)).toBe('video');
            expect(getFileType({extension: 'pdf'} as unknown as FileInfo)).toBe('pdf');
            expect(getFileType({extension: 'arr'} as unknown as FileInfo)).toBe('other');
            expect(getFileType({} as unknown as FileInfo)).toBe('other');
        });
    });

    describe('getLocalFilePathFromFile', () => {
        it('should return correct local file path from file', () => {
            expect(getLocalFilePathFromFile('http://server.com', {id: 'someid', name: 'image.png', extension: 'png'} as unknown as FileInfo)).toBe(`file:///test-cache-directory/${urlSafeBase64Encode('http://server.com')}/Files/image-someid.png`);
            expect(getLocalFilePathFromFile('http://server.com', {id: 'someid', name: 'image.png'} as unknown as FileInfo)).toBe(`file:///test-cache-directory/${urlSafeBase64Encode('http://server.com')}/Files/image-someid.png`);
            expect(getLocalFilePathFromFile('http://server.com', {id: 'someid', extension: 'png'} as unknown as FileInfo)).toBe(`file:///test-cache-directory/${urlSafeBase64Encode('http://server.com')}/Files/someid.png`);
            expect(getLocalFilePathFromFile('http://server.com', {id: 'someid'} as unknown as FileInfo)).toBe(`file:///test-cache-directory/${urlSafeBase64Encode('http://server.com')}/Files/someid`);
            expect(() => getLocalFilePathFromFile('http://server.com', {extension: 'png'} as unknown as FileInfo)).toThrow('File path could not be set');
        });
    });

    describe('extractFileInfo', () => {
        it('should extract file info correctly', async () => {
            const files = [{uri: 'file://somefile', fileSize: 12345, fileName: 'file.png', type: 'image/png'}];
            let result = await extractFileInfo([]);
            expect(result).toEqual([]);
            result = await extractFileInfo([{fileName: 'file.png'}]);
            expect(result).toEqual([]);
            expect(logError).toHaveBeenCalled();
            result = await extractFileInfo(files);
            expect(result).toEqual(expect.any(Array));
            result = await extractFileInfo([{uri: 'file://somefile', size: 12345, fileName: 'file.png', type: 'image/png'}]);
            expect(result).toEqual(expect.any(Array));
        });

        it('should read the size from the local file when the asset has no file size', async () => {
            jest.mocked(File).mockImplementationOnce(() => ({info: () => ({exists: true, size: 999})}) as unknown as File);

            const result = await extractFileInfo([{uri: 'file:///tmp/A1B2C3.jpg', fileName: 'A1B2C3.jpg', type: 'image/jpg'}] as unknown as Asset[]);

            expect(result).toHaveLength(1);
            expect(result[0].name).toBe('A1B2C3.jpg');
            expect(result[0].size).toBe(999);
            expect(logError).not.toHaveBeenCalled();
        });
    });

    describe('fileSizeWarning', () => {
        it('should return correct file size warning', () => {
            const msg = fileSizeWarning(intl, 10485760);
            expect(msg).toBe('Files must be less than 10 MB');
        });
    });

    describe('fileMaxWarning', () => {
        it('should return correct file max warning', () => {
            const msg = fileMaxWarning(intl, 10);
            expect(msg).toBe('Uploads limited to 10 files maximum.');
        });
    });

    describe('uploadDisabledWarning', () => {
        it('should return correct upload disabled warning', () => {
            const msg = uploadDisabledWarning(intl);
            expect(msg).toBe('File uploads from mobile are disabled.');
        });
    });

    describe('getUploadErrorMessage', () => {
        it('should map iOS network errors to user-friendly message', () => {
            const msg = getUploadErrorMessage(intl, 'URLSessionTask failed with error: The Internet connection appears to be offline.');
            expect(msg).toBe("File couldn't be uploaded. Check your connection and try again.");
        });

        it('should map Android network errors to user-friendly message', () => {
            const msg = getUploadErrorMessage(intl, 'Network error', 'java.net.UnknownHostException');
            expect(msg).toBe("File couldn't be uploaded. Check your connection and try again.");
        });

        it('should explain a refusal by a permission policy instead of showing the server text', () => {
            const msg = getUploadErrorMessage(intl, 'server text', 'api.file.upload_file.abac_denied.app_error');
            expect(msg).toBe('File uploads are restricted in this channel');
        });

        it('should return original message for non-network errors', () => {
            const originalMessage = 'Some other error occurred';
            const msg = getUploadErrorMessage(intl, originalMessage);
            expect(msg).toBe(originalMessage);
        });
    });

    describe('fileExistsWithSize', () => {
        const mockFile = (exists: boolean, size: number) => {
            jest.mocked(File).mockImplementationOnce(() => ({exists, size} as unknown as File));
        };

        it('should return true when the file exists and the size matches', () => {
            mockFile(true, 1024);
            expect(fileExistsWithSize('somePath', 1024)).toBe(true);
        });

        it('should return false when the file on disk is smaller than expected', () => {
            mockFile(true, 55_900_000);
            expect(fileExistsWithSize('somePath', 155_000_000)).toBe(false);
        });

        it('should return false when the file does not exist', () => {
            mockFile(false, 0);
            expect(fileExistsWithSize('somePath', 1024)).toBe(false);
        });

        it('should fall back to an existence check when the expected size is unknown', () => {
            mockFile(true, 55_900_000);
            expect(fileExistsWithSize('somePath', undefined)).toBe(true);
        });

        it('should reuse a file larger than expected so a size mismatch cannot thrash the cache', () => {
            mockFile(true, 2048);
            expect(fileExistsWithSize('somePath', 1024)).toBe(true);
        });
    });

    describe('filesLocalPathValidation', () => {
        const fileModel = (localPath: string, size: number) => ({
            toFileInfo: () => ({id: 'f1', localPath, size} as FileInfo),
        } as unknown as FileModel);

        it('should clear the local path when the cached file is smaller than the file size', () => {
            jest.mocked(File).mockImplementationOnce(() => ({exists: true, size: 500} as unknown as File));
            const [info] = filesLocalPathValidation([fileModel('/some/path.pdf', 5000)], 'user1');
            expect(info.localPath).toBe('');
        });

        it('should keep the local path when the cached file is complete', () => {
            jest.mocked(File).mockImplementationOnce(() => ({exists: true, size: 5000} as unknown as File));
            const [info] = filesLocalPathValidation([fileModel('/some/path.pdf', 5000)], 'user1');
            expect(info.localPath).toBe('/some/path.pdf');
        });
    });

    describe('hasWriteStoragePermission', () => {
        it('should check write storage permission', async () => {
            // @ts-expect-error type def
            Permissions.check.mockResolvedValue(Permissions.RESULTS.GRANTED);
            const result = await hasWriteStoragePermission(intl);
            expect(result).toBe(true);
        });
    });

    describe('getAllFilesInCachesDirectory', () => {
        it('should get all files in caches directory', () => {
            const result = getAllFilesInCachesDirectory('http://server.com');
            expect(result.files).toEqual(expect.any(Array));
        });
    });

    describe('isCacheFilePath', () => {
        beforeAll(() => {
            // The global expo-file-system mock has no path logic, so use the real normalize
            Paths.normalize = jest.requireActual('../../../node_modules/expo-file-system/src/pathUtilities').PathUtilities.normalize;
        });

        it('should accept a path returned by getLocalFilePathFromFile', () => {
            expect(isCacheFilePath(getLocalFilePathFromFile('http://server.com', {id: 'someid'} as unknown as FileInfo))).toBe(true);
        });

        it('should reject a path outside the cache directory', () => {
            expect(isCacheFilePath('/storage/emulated/0/DCIM/Mattermost/a.png')).toBe(false);
        });

        it('should accept a path whose traversal stays inside the cache directory', () => {
            expect(isCacheFilePath(`${Paths.cache.uri}a/../b.pdf`)).toBe(true);
        });

        it('should reject traversal out of the cache directory', () => {
            expect(isCacheFilePath(`${Paths.cache.uri}../x`)).toBe(false);
        });

        it('should reject encoded traversal out of the cache directory', () => {
            expect(isCacheFilePath(`${Paths.cache.uri}%2e%2e/x`)).toBe(false);
        });
    });

    describe('pathWithPrefix', () => {
        it('should return correct path with prefix', () => {
            expect(pathWithPrefix('file://', 'file://something')).toEqual('file://something');
            expect(pathWithPrefix('file://', 'something')).toEqual('file://something');
        });
    });
});

