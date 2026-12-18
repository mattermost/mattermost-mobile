// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent} from '@testing-library/react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';

import Files from '@components/files';
import ProgressiveImage from '@components/progressive_image';
import {Screens} from '@constants';
import Preferences from '@constants/preferences';
import {renderWithEverything, renderWithIntlAndTheme} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import Acknowledgements from './acknowledgements';
import Body from './body';
import Message from './message';
import PostAttributes from './post_attributes';
import UnverifiedFilesPlaceholder from './unverified_files_placeholder';

jest.mock('./message', () => ({
    __esModule: true,
    default: jest.fn(),
}));

// Render order of the mocked children, which render one after the other.
const renderOrder: string[] = [];
jest.mocked(Message).mockImplementation(() => {
    renderOrder.push('message');
    return React.createElement(View, {testID: 'message'}, null);
});

jest.mock('./post_attributes', () => ({
    __esModule: true,
    default: jest.fn(),
}));
jest.mocked(PostAttributes).mockImplementation(() => {
    renderOrder.push('post_attributes');
    return React.createElement(View, {testID: 'post-attributes'}, null);
});

jest.mock('./acknowledgements', () => ({
    __esModule: true,
    default: jest.fn(),
}));
jest.mocked(Acknowledgements).mockImplementation(() =>
    React.createElement(View, {testID: 'acknowledgements'}, null),
);

jest.mock('@components/files', () => ({
    __esModule: true,
    default: jest.fn(),
}));
jest.mock('./unverified_files_placeholder', () => ({
    __esModule: true,
    default: jest.fn(),
}));
jest.mocked(Files).mockImplementation(() =>
    React.createElement(View, {testID: 'files'}, null),
);
jest.mocked(UnverifiedFilesPlaceholder).mockImplementation(() =>
    React.createElement(View, {testID: 'unverified-files-placeholder'}, null),
);

describe('Body attachment render state', () => {
    const theme = Preferences.THEMES.denim;

    type Options = {
        message?: string;
        attachments?: MessageAttachment[];
        filesInfo?: FileInfo[];
        isRedactionVerified?: boolean;
        isPendingOrFailed?: boolean;
        isChannelWriteDenied?: boolean;
    };

    const body = (metadata: PostMetadata, options: Options = {}) => {
        const {filesInfo = [], isRedactionVerified = true, isPendingOrFailed = false, isChannelWriteDenied = false} = options;
        const post = TestHelper.fakePostModel({
            id: 'post-id',
            message: options.message ?? 'a message',
            props: {attachments: options.attachments},
            metadata,
        });

        return (
            <Body
                appsEnabled={false}
                mmBlocksEnabled={false}
                filesInfo={filesInfo}
                hasReactions={false}
                highlight={false}
                highlightReplyBar={false}
                isEphemeral={false}
                isJumboEmoji={false}
                isPendingOrFailed={isPendingOrFailed}
                isPostAcknowledgementEnabled={true}
                isPostAddChannelMember={false}
                isChannelWriteDenied={isChannelWriteDenied}
                isRedactionVerified={isRedactionVerified}
                redactionRequiredEpoch={3}
                location={Screens.CHANNEL}
                post={post}
                theme={theme}
                isChannelAutotranslated={false}
            />
        );
    };

    const renderBody = (...args: Parameters<typeof body>) => renderWithIntlAndTheme(body(...args));
    const aFile = [{id: 'fileid', name: 'a.png', extension: 'png'} as FileInfo];

    it('should render the post attributes above the message, with the post and where it is shown', () => {
        renderOrder.length = 0;
        const {getByTestId} = renderBody({});

        expect(getByTestId('post-attributes')).toBeTruthy();
        expect(renderOrder).toEqual(['post_attributes', 'message']);
        expect(PostAttributes).toHaveBeenCalledWith(expect.objectContaining({location: Screens.CHANNEL, post: expect.objectContaining({id: 'post-id'})}), undefined);
    });

    it('fits a linked image to the conversation pane without an uploaded file', async () => {
        const {database} = await TestHelper.setupServerDatabase();
        const url = 'https://example.com/preview.png';
        const metadata: PostMetadata = {
            embeds: [{type: 'image', url, data: {}}],
            images: {[url]: {width: 1000, height: 200}},
        };
        const {getByTestId, UNSAFE_getByType: getByType} = renderWithEverything(body(metadata, {message: url}), {database});

        for (const width of [275, 474, 275]) {
            fireEvent(getByTestId('message'), 'layout', {nativeEvent: {layout: {width}}});
            expect(StyleSheet.flatten(getByType(ProgressiveImage).props.style).width).toBe(width);
        }
    });

    it('fits an attachment image inside the card padding and borders as the pane resizes', async () => {
        const {database} = await TestHelper.setupServerDatabase();
        const url = 'https://example.com/chart.png';
        const metadata: PostMetadata = {
            embeds: [{type: 'message_attachment', url, data: {}}],
            images: {[url]: {width: 1000, height: 200}},
        };
        const attachments = [{id: 1, image_url: url}];
        const {getByTestId, UNSAFE_getByType: getByType} = renderWithEverything(body(metadata, {attachments}), {database});

        for (const [width, imageWidth] of [[275, 247], [474, 446], [24, 0], [275, 247]]) {
            fireEvent(getByTestId('message'), 'layout', {nativeEvent: {layout: {width}}});
            expect(StyleSheet.flatten(getByType(ProgressiveImage).props.style).width).toBe(imageWidth);
        }
    });

    it('passes the pane width to markdown images without an embed or uploaded file', () => {
        const url = 'https://example.com/inline.png';
        const images = {[url]: {width: 1000, height: 200}};
        const {getByTestId} = renderBody({images}, {message: `![preview](${url})`});

        fireEvent(getByTestId('message'), 'layout', {nativeEvent: {layout: {width: 275}}});
        expect(jest.mocked(Message).mock.lastCall?.[0].layoutWidth).toBe(275);
    });

    it('sizes inline files to the post body when the conversation pane resizes', () => {
        const {getByTestId} = renderBody({} as PostMetadata, {filesInfo: aFile});

        for (const width of [474, 275, 474]) {
            fireEvent(getByTestId('files'), 'layout', {nativeEvent: {layout: {width}}});
            expect(jest.mocked(Files).mock.lastCall?.[0].layoutWidth).toBe(width);
        }
    });

    it('keeps the message width current while files are hidden pending verification', () => {
        const metadata = {} as PostMetadata;
        const {getByTestId, queryByTestId, rerender} = renderBody(metadata, {filesInfo: aFile});
        fireEvent(getByTestId('files'), 'layout', {nativeEvent: {layout: {width: 474}}});
        expect(jest.mocked(Message).mock.lastCall?.[0].layoutWidth).toBe(474);

        rerender(body(metadata, {filesInfo: aFile, isRedactionVerified: false}));
        expect(queryByTestId('files')).toBeNull();
        fireEvent(getByTestId('message'), 'layout', {nativeEvent: {layout: {width: 275}}});
        expect(jest.mocked(Message).mock.lastCall?.[0].layoutWidth).toBe(275);

        rerender(body(metadata, {filesInfo: aFile}));
        expect(jest.mocked(Files).mock.lastCall?.[0].layoutWidth).toBe(275);
    });

    it('should render the placeholder when the post has redacted files', () => {
        const {getByTestId} = renderBody({redacted_file_count: 2} as PostMetadata);

        expect(getByTestId('redacted-files-placeholder')).toBeTruthy();
    });

    it('should not render the placeholder when no files are redacted', () => {
        const {queryByTestId} = renderBody({redacted_file_count: 0} as PostMetadata);

        expect(queryByTestId('redacted-files-placeholder')).toBeNull();
    });

    it('should render neither the files nor the restricted placeholder while the decision is stale', () => {
        // The central safety property. Cached file records are not evidence the user may still see
        // them, and a stale redacted count is not evidence they may not.
        const {queryByTestId, getByTestId} = renderBody(
            {redacted_file_count: 0} as PostMetadata,
            {filesInfo: aFile, isRedactionVerified: false},
        );

        expect(queryByTestId('files')).toBeNull();
        expect(queryByTestId('redacted-files-placeholder')).toBeNull();
        expect(getByTestId('unverified-files-placeholder')).toBeTruthy();
    });

    it('should hide a stale denial rather than assert it', () => {
        const {queryByTestId, getByTestId} = renderBody(
            {redacted_file_count: 2} as PostMetadata,
            {isRedactionVerified: false},
        );

        expect(queryByTestId('redacted-files-placeholder')).toBeNull();
        expect(getByTestId('unverified-files-placeholder')).toBeTruthy();
    });

    it('should render exactly one of files or the restricted placeholder once verified', () => {
        const allowed = renderBody({redacted_file_count: 0} as PostMetadata, {filesInfo: aFile});
        expect(allowed.getByTestId('files')).toBeTruthy();
        expect(allowed.queryByTestId('redacted-files-placeholder')).toBeNull();
        expect(allowed.queryByTestId('unverified-files-placeholder')).toBeNull();

        // The server clears metadata.files whenever it sets a redacted count, so these two are
        // mutually exclusive in practice; stored files are passed anyway so this asserts the client
        // enforces it rather than assuming it.
        const denied = renderBody({redacted_file_count: 2} as PostMetadata, {filesInfo: aFile});
        expect(denied.queryByTestId('files')).toBeNull();
        expect(denied.getByTestId('redacted-files-placeholder')).toBeTruthy();
        expect(denied.queryByTestId('unverified-files-placeholder')).toBeNull();
    });

    it('should not gate a pending local post that has never reached the server', () => {
        const {getByTestId, queryByTestId} = renderBody(
            {} as PostMetadata,
            {filesInfo: aFile, isRedactionVerified: false, isPendingOrFailed: true},
        );

        expect(getByTestId('files')).toBeTruthy();
        expect(queryByTestId('unverified-files-placeholder')).toBeNull();
    });

    it('should not show any attachment state for a text-only post', () => {
        const {queryByTestId} = renderBody({} as PostMetadata, {isRedactionVerified: false});

        expect(queryByTestId('unverified-files-placeholder')).toBeNull();
        expect(queryByTestId('files')).toBeNull();
    });

    it('should hide the acknowledge button while a write access policy denies the channel', () => {
        const metadata = {priority: {requested_ack: true}} as PostMetadata;

        expect(renderBody(metadata).queryByTestId('acknowledgements')).not.toBeNull();
        expect(renderBody(metadata, {isChannelWriteDenied: true}).queryByTestId('acknowledgements')).toBeNull();
    });
});
