// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {renderFirstPage} from '@mattermost/pdf-page-renderer';
import React from 'react';
import {StyleSheet} from 'react-native';

import {downloadFile, fetchFilesInfo} from '@actions/remote/file';
import {useDownloadFileAndPreview} from '@hooks/files';
import {fireEvent, renderWithIntlAndTheme, screen, waitFor} from '@test/intl-test-helper';
import {deleteFile, fileExists} from '@utils/file';
import {openGalleryAtIndex} from '@utils/gallery';

import AppsFormPreview from './apps_form_preview';

jest.mock('@actions/remote/file', () => ({
    ...jest.requireActual('@actions/remote/file'),
    downloadFile: jest.fn(),
    fetchFilesInfo: jest.fn(),
}));

jest.mock('@context/server', () => ({
    useServerUrl: jest.fn(() => 'https://server.test'),
}));

jest.mock('@components/markdown', () => {
    const {Text} = require('react-native');
    return function MockMarkdown(props: {value: string}) {
        return <Text>{props.value}</Text>;
    };
});

jest.mock('@hooks/files', () => ({
    useDownloadFileAndPreview: jest.fn(),
}));

jest.mock('@utils/file', () => ({
    ...jest.requireActual('@utils/file'),
    deleteFile: jest.fn(),
    fileExists: jest.fn(),
}));

jest.mock('@utils/gallery', () => ({
    ...jest.requireActual('@utils/gallery'),
    openGalleryAtIndex: jest.fn(),
}));

jest.mock('@components/files/file', () => {
    const {Text} = require('react-native');
    return function MockFile(props: {file: FileInfo; asCard: boolean; iconOnly?: boolean; onOptionsPress?: unknown}) {
        return <Text testID='file-card'>{`${props.file.name} card=${props.asCard} iconOnly=${Boolean(props.iconOnly)} options=${Boolean(props.onOptionsPress)}`}</Text>;
    };
});

jest.mock('@components/progressive_image', () => {
    const {Text} = require('react-native');
    return function MockProgressiveImage(props: {imageUri?: string; style?: unknown}) {
        return (
            <Text
                testID='inline-image'
                style={props.style}
            >
                {props.imageUri}
            </Text>
        );
    };
});

const FILE_ID = 'abcdefghijklmnopqrstuvwxyz';
const MB = 1024 * 1024;

const pdf = {id: FILE_ID, name: 'load-plan.pdf', extension: 'pdf', mime_type: 'application/pdf', size: MB, has_preview_image: false} as FileInfo;
const png = {id: FILE_ID, name: 'chart.png', extension: 'png', mime_type: 'image/png', size: MB, has_preview_image: true, width: 480, height: 320} as FileInfo;

const field = (props: Partial<AppField> = {}): AppField => ({name: 'preview', type: 'preview', label: 'Load plan', preview_file_id: FILE_ID, ...props});

const mockToggleDownloadAndPreview = jest.fn();

function renderPreview(props: Partial<React.ComponentProps<typeof AppsFormPreview>> = {}) {
    renderWithIntlAndTheme(
        <AppsFormPreview
            field={field()}
            testID='preview'
            canDownloadFiles={true}
            enableSecureFilePreview={false}
            {...props}
        />,
    );

    // Pages are drawn at the measured width.
    fireEvent(screen.getByTestId('preview'), 'layout', {nativeEvent: {layout: {width: 300, height: 0, x: 0, y: 0}}});
}

const previewElement = (testID: string) => (
    <AppsFormPreview
        key={testID}
        field={field({name: testID})}
        testID={testID}
        canDownloadFiles={true}
        enableSecureFilePreview={false}
    />
);

// Two previews of the same PDF, as a dialog can have.
function renderTwoPreviews() {
    const result = renderWithIntlAndTheme(
        <>
            {previewElement('first')}
            {previewElement('second')}
        </>,
    );
    for (const testID of ['first', 'second']) {
        fireEvent(screen.getByTestId(testID), 'layout', {nativeEvent: {layout: {width: 300, height: 0, x: 0, y: 0}}});
    }
    return result;
}

describe('AppsFormPreview', () => {
    beforeEach(() => {
        jest.mocked(fetchFilesInfo).mockReset();
        jest.mocked(downloadFile).mockReset().mockReturnValue(Promise.resolve({ok: true}) as ReturnType<typeof downloadFile>);
        jest.mocked(renderFirstPage).mockReset().mockResolvedValue({uri: 'file:///cache/page.png', width: 298, height: 386, pageCount: 6});
        jest.mocked(fileExists).mockReset().mockReturnValue(false);
        jest.mocked(deleteFile).mockReset();
        jest.mocked(useDownloadFileAndPreview).mockReturnValue({toggleDownloadAndPreview: mockToggleDownloadAndPreview} as unknown as ReturnType<typeof useDownloadFileAndPreview>);
        mockToggleDownloadAndPreview.mockReset();
    });

    it('renders nothing and fetches nothing without a file ID', () => {
        renderWithIntlAndTheme(
            <AppsFormPreview
                field={field({preview_file_id: undefined})}
                testID='preview'
                canDownloadFiles={true}
                enableSecureFilePreview={false}
            />,
        );

        expect(screen.queryByTestId('preview')).toBeNull();
        expect(fetchFilesInfo).not.toHaveBeenCalled();
    });

    it('shows the label and help text', async () => {
        jest.mocked(fetchFilesInfo).mockResolvedValue({files: [png]});
        renderPreview({field: field({description: 'The **current** plan'})});

        expect(screen.getByText('Load plan')).toBeTruthy();
        expect(await screen.findByTestId('inline-image')).toBeTruthy();
        expect(screen.getByTestId('preview.description')).toBeTruthy();
    });

    it('shows "Preview unavailable" when the file info can\'t be fetched', async () => {
        jest.mocked(fetchFilesInfo).mockResolvedValue({files: []});
        renderPreview();

        expect((await screen.findByTestId('preview.unavailable')).props.children).toBe('Preview unavailable');
    });

    it('shows a file card, with no options menu, for subtype "file"', async () => {
        jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
        renderPreview({field: field({subtype: 'file'})});

        expect(await screen.findByText('load-plan.pdf card=true iconOnly=false options=false')).toBeTruthy();
        expect(downloadFile).not.toHaveBeenCalled();
    });

    it('shows a file card for a file that is neither an image nor a PDF', async () => {
        jest.mocked(fetchFilesInfo).mockResolvedValue({files: [{...pdf, name: 'notes.docx', extension: 'docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}]});
        renderPreview();

        expect(await screen.findByTestId('preview.card')).toBeTruthy();
    });

    describe('PDF', () => {
        it('downloads the file and shows its first page, inside the frame\'s border and cropped to max_height', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            renderPreview({field: field({preview_max_height: 250})});

            const page = await screen.findByTestId('preview.page');
            expect([page.props.source].flat()).toEqual([{uri: 'file:///cache/page.png'}]);
            expect(StyleSheet.flatten(page.props.style)).toEqual(expect.objectContaining({width: 298, height: 386}));
            expect(StyleSheet.flatten(screen.getByTestId('preview.crop').props.style)).toEqual(expect.objectContaining({maxHeight: 250}));

            // The 300-wide container less the frame's 1-wide border on each side.
            const path = jest.mocked(downloadFile).mock.calls[0][2];
            expect(renderFirstPage).toHaveBeenCalledWith(path, 298);
        });

        it('draws a PDF that is already downloaded without downloading it again', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            jest.mocked(fileExists).mockReturnValue(true);
            renderPreview();

            expect(await screen.findByTestId('preview.page')).toBeTruthy();
            expect(downloadFile).not.toHaveBeenCalled();
            expect(renderFirstPage).toHaveBeenCalled();
        });

        it('shows nothing from the old file while a new file loads', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValueOnce({files: [pdf]}).mockReturnValueOnce(new Promise(() => undefined));
            renderPreview();
            expect(await screen.findByTestId('preview.page')).toBeTruthy();

            screen.rerender(
                <AppsFormPreview
                    field={field({preview_file_id: 'zyxwvutsrqponmlkjihgfedcba'})}
                    testID='preview'
                    canDownloadFiles={true}
                    enableSecureFilePreview={false}
                />,
            );

            await waitFor(() => expect(screen.queryByTestId('preview.page')).toBeNull());
        });

        it('opens the file when the page is pressed', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            renderPreview();

            fireEvent.press(await screen.findByTestId('preview.page'));

            expect(mockToggleDownloadAndPreview).toHaveBeenCalledWith(pdf);
        });

        it('opens the file once when the page is double-tapped', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            renderPreview();
            const page = await screen.findByTestId('preview.page');

            fireEvent.press(page);
            fireEvent.press(page);

            expect(mockToggleDownloadAndPreview).toHaveBeenCalledTimes(1);
        });

        it.each([
            ['secure file preview is on', {enableSecureFilePreview: true}, pdf],
            ['downloads are disabled', {canDownloadFiles: false}, pdf],
            ['it is over 10 MB', {}, {...pdf, size: (10 * MB) + 1}],
        ])('shows a file card without downloading when %s', async (_, props, file) => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [file]});
            renderPreview(props);

            expect(await screen.findByTestId('preview.card')).toBeTruthy();
            expect(downloadFile).not.toHaveBeenCalled();
            expect(renderFirstPage).not.toHaveBeenCalled();
        });

        it('shows a file card when the page can\'t be drawn, such as for a password-protected PDF', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            jest.mocked(renderFirstPage).mockRejectedValue(Object.assign(new Error('locked'), {code: 'PASSWORD_REQUIRED'}));
            renderPreview();

            expect(await screen.findByTestId('preview.card')).toBeTruthy();

            // The downloaded file is complete, so it is kept for opening.
            expect(deleteFile).not.toHaveBeenCalled();
        });

        it('shows a file card, and deletes the partial file, when the download fails', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            jest.mocked(downloadFile).mockReturnValue(Promise.reject(new Error('offline')) as ReturnType<typeof downloadFile>);
            renderPreview();

            expect(await screen.findByTestId('preview.card')).toBeTruthy();
            expect(renderFirstPage).not.toHaveBeenCalled();
            expect(deleteFile).toHaveBeenCalledWith(jest.mocked(downloadFile).mock.calls[0][2]);
        });

        it('downloads a PDF once when several previews show it, and draws each', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            let resolveDownload: (value: unknown) => void = () => undefined;
            jest.mocked(downloadFile).mockReturnValue(new Promise((resolve) => {
                resolveDownload = resolve;
            }) as ReturnType<typeof downloadFile>);
            renderTwoPreviews();
            await waitFor(() => expect(renderFirstPage).not.toHaveBeenCalled());
            await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));

            resolveDownload({ok: true});

            expect(await screen.findByTestId('first.page')).toBeTruthy();
            expect(await screen.findByTestId('second.page')).toBeTruthy();
            expect(downloadFile).toHaveBeenCalledTimes(1);
        });

        it('keeps a shared download going while another preview still waits for it', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            let resolveDownload: (value: unknown) => void = () => undefined;
            const cancel = jest.fn();
            jest.mocked(downloadFile).mockReturnValue(Object.assign(new Promise((resolve) => {
                resolveDownload = resolve;
            }), {cancel}) as unknown as ReturnType<typeof downloadFile>);
            const {rerender} = renderTwoPreviews();
            await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));

            rerender(previewElement('second'));
            resolveDownload({ok: true});

            expect(await screen.findByTestId('second.page')).toBeTruthy();
            expect(cancel).not.toHaveBeenCalled();
            expect(deleteFile).not.toHaveBeenCalled();
        });

        it('starts a new download, instead of joining the cancelled one, when the width changes mid-download', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            let rejectFirst: (error: Error) => void = () => undefined;
            const first = Object.assign(new Promise((_, reject) => {
                rejectFirst = reject;
            }), {cancel: jest.fn()});
            jest.mocked(downloadFile).
                mockReturnValueOnce(first as unknown as ReturnType<typeof downloadFile>).
                mockReturnValueOnce(Promise.resolve({ok: true}) as ReturnType<typeof downloadFile>);
            renderPreview();
            await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));

            // The cancelled request settles only after the replacement preview has asked for the file.
            fireEvent(screen.getByTestId('preview'), 'layout', {nativeEvent: {layout: {width: 320, height: 0, x: 0, y: 0}}});
            await waitFor(() => expect(fetchFilesInfo).toHaveBeenCalledTimes(2));
            expect(first.cancel).toHaveBeenCalled();
            rejectFirst(new Error('cancelled'));

            expect(await screen.findByTestId('preview.page')).toBeTruthy();
            expect(downloadFile).toHaveBeenCalledTimes(2);
            expect(renderFirstPage).toHaveBeenLastCalledWith(expect.any(String), 318);
        });

        it('cancels the download and deletes the partial file when the preview closes', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [pdf]});
            let rejectDownload: (error: Error) => void = () => undefined;
            const cancel = jest.fn(() => rejectDownload(new Error('cancelled')));
            const download = Object.assign(new Promise((_, reject) => {
                rejectDownload = reject;
            }), {cancel});
            jest.mocked(downloadFile).mockReturnValue(download as unknown as ReturnType<typeof downloadFile>);
            renderPreview();
            await waitFor(() => expect(downloadFile).toHaveBeenCalled());

            screen.unmount();

            expect(cancel).toHaveBeenCalled();
            await waitFor(() => expect(deleteFile).toHaveBeenCalledWith(jest.mocked(downloadFile).mock.calls[0][2]));
        });
    });

    describe('image', () => {
        it('shows the server preview image, and opens the gallery without actions when pressed', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [png]});
            renderPreview();

            expect(await screen.findByTestId('inline-image')).toBeTruthy();
            fireEvent.press(screen.getByTestId('preview.image'));

            await waitFor(() => expect(openGalleryAtIndex).toHaveBeenCalled());
            const [, index, items, hideActions] = jest.mocked(openGalleryAtIndex).mock.calls[0];
            expect(index).toBe(0);
            expect(items[0].id).toBe(FILE_ID);
            expect(hideActions).toBe(true);
        });

        it('shows an icon-only file card for an image over 10 MB with no preview image, so the image isn\'t loaded', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [{...png, size: (10 * MB) + 1, has_preview_image: false}]});
            renderPreview();

            expect(await screen.findByText('chart.png card=true iconOnly=true options=false')).toBeTruthy();
        });

        it('scales a wide image down to fit inside the frame\'s border', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [{...png, width: 1200, height: 600}]});
            renderPreview();

            const image = await screen.findByTestId('inline-image');
            expect(StyleSheet.flatten(image.props.style)).toEqual(expect.objectContaining({width: 298, height: 149}));
        });

        it('shows an image over 10 MB inline when it has a preview image', async () => {
            jest.mocked(fetchFilesInfo).mockResolvedValue({files: [{...png, size: (10 * MB) + 1}]});
            renderPreview();

            expect(await screen.findByTestId('inline-image')).toBeTruthy();
        });
    });
});
