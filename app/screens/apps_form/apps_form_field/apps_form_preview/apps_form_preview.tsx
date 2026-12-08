// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {renderFirstPage, type RenderedPage} from '@mattermost/pdf-page-renderer';
import {Image} from 'expo-image';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Pressable, Text, TouchableWithoutFeedback, View, type LayoutChangeEvent} from 'react-native';
import Animated from 'react-native-reanimated';

import {buildFilePreviewUrl, buildFileUrl, downloadFile, fetchFilesInfo} from '@actions/remote/file';
import File from '@components/files/file';
import FormattedText from '@components/formatted_text';
import Markdown from '@components/markdown';
import ProgressiveImage from '@components/progressive_image';
import {Screens} from '@constants';
import {GalleryInit} from '@context/gallery';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {useDownloadFileAndPreview} from '@hooks/files';
import {useGalleryItem} from '@hooks/gallery';
import {usePreventDoubleTap} from '@hooks/utils';
import {getFullErrorMessage} from '@utils/errors';
import {deleteFile, fileExists, getLocalFilePathFromFile, isImage, isPdf} from '@utils/file';
import {fileToGalleryItem, openGalleryAtIndex} from '@utils/gallery';
import {logDebug} from '@utils/log';
import {makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

type Props = {
    field: AppField;
    testID: string;
    canDownloadFiles: boolean;
    enableSecureFilePreview: boolean;
};

// A larger PDF, or a larger image with no preview image, shows as a file card, so opening the
// dialog doesn't download it. Matches the webapp.
const MAX_INLINE_FILE_SIZE = 10 * 1024 * 1024;

// Pages and images are sized to fit inside the frame's border.
const FRAME_BORDER_WIDTH = 1;

const noop = () => undefined;

type SharedDownload = {promise: Promise<unknown>; cancel: () => void; cancelled: boolean; users: number};

// Previews of the same file share one download, so none reads or deletes a file another is writing.
const downloads = new Map<string, SharedDownload>();

// Starts once `previous`, a cancelled download of the same path, has finished cleaning up.
const startDownload = (serverUrl: string, fileId: string, path: string, previous?: SharedDownload) => {
    let request: ReturnType<typeof downloadFile> | undefined;
    const created: SharedDownload = {
        promise: Promise.resolve(previous?.promise.catch(noop)).then(() => {
            if (created.cancelled) {
                throw new Error('The download was cancelled.');
            }
            if (fileExists(path)) {
                return undefined;
            }
            request = downloadFile(serverUrl, fileId, path);
            return request;
        }).catch((error) => {
            // A partial file would later be opened as if it were complete.
            if (request) {
                deleteFile(path);
            }
            throw error;
        }).finally(() => {
            if (downloads.get(path) === created) {
                downloads.delete(path);
            }
        }),
        cancel: () => {
            created.cancelled = true;
            request?.cancel?.();
        },
        cancelled: false,
        users: 0,
    };

    // Handled by each preview that waits; this only stops an unhandled rejection after a cancel.
    created.promise.catch(noop);
    downloads.set(path, created);
    return created;
};

const joinDownload = (serverUrl: string, fileId: string, path: string) => {
    let entry = downloads.get(path);
    if (!entry && fileExists(path)) {
        return {promise: Promise.resolve(), leave: noop};
    }
    if (!entry || entry.cancelled) {
        entry = startDownload(serverUrl, fileId, path, entry);
    }

    const joined = entry;
    joined.users += 1;
    let left = false;
    return {
        promise: joined.promise,
        leave: () => {
            if (left) {
                return;
            }
            left = true;
            joined.users -= 1;
            if (joined.users === 0 && downloads.get(path) === joined) {
                joined.cancel();
            }
        },
    };
};

const messages = defineMessages({
    unavailable: {
        id: 'interactive_dialog.preview.unavailable',
        defaultMessage: 'Preview unavailable',
    },
    open: {
        id: 'interactive_dialog.preview.open',
        defaultMessage: 'Open {name}',
    },
});

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {marginTop: 15, marginBottom: 10, marginHorizontal: 15},
    label: {color: theme.centerChannelColor, marginBottom: 10, ...typography('Body', 100, 'Regular')},
    description: {marginTop: 8},
    descriptionText: {color: theme.centerChannelColor, ...typography('Body', 75, 'Regular')},
    frame: {
        overflow: 'hidden',
        borderWidth: FRAME_BORDER_WIDTH,
        borderColor: `${theme.centerChannelColor}29`,
        borderRadius: 4,
        backgroundColor: theme.centerChannelBg,
    },
    imageFrame: {alignItems: 'center'},
    unavailable: {padding: 12, color: `${theme.centerChannelColor}A3`, ...typography('Body', 100, 'Regular')},
    pressed: {opacity: 0.72},
}));

type Content =
    | {kind: 'loading'}
    | {kind: 'unavailable'}
    | {kind: 'card'; file: FileInfo; iconOnly?: boolean}
    | {kind: 'image'; file: FileInfo}
    | {kind: 'pdf'; file: FileInfo; page: RenderedPage};

// Displays the file a dialog's preview element names; pressing it opens the file.
const AppsFormPreview = ({field, testID, canDownloadFiles, enableSecureFilePreview}: Props) => {
    const theme = useTheme();
    const intl = useIntl();
    const serverUrl = useServerUrl();
    const style = getStyleSheet(theme);
    const fileId = field.preview_file_id;
    const [width, setWidth] = useState(0);
    const innerWidth = width - (2 * FRAME_BORDER_WIDTH);
    const [content, setContent] = useState<Content>({kind: 'loading'});
    const {toggleDownloadAndPreview} = useDownloadFileAndPreview(enableSecureFilePreview);

    const onLayout = useCallback((e: LayoutChangeEvent) => {
        setWidth(Math.round(e.nativeEvent.layout.width));
    }, []);

    useEffect(() => {
        if (!fileId || !width) {
            return undefined;
        }

        let cancelled = false;
        let leaveDownload: () => void = noop;
        const show = (next: Content) => {
            if (!cancelled) {
                setContent(next);
            }
        };

        // Nothing from a previous file stays on screen, or opens, while this one loads.
        setContent({kind: 'loading'});

        (async () => {
            const {files} = await fetchFilesInfo(serverUrl, [fileId]);
            const file = files[0];
            if (!file) {
                show({kind: 'unavailable'});
                return;
            }

            const tooLarge = file.size > MAX_INLINE_FILE_SIZE;
            if (field.subtype !== 'file' && isImage(file)) {
                // Its card would otherwise load the full image as a thumbnail.
                const onlyOriginal = tooLarge && !file.has_preview_image;
                show(onlyOriginal ? {kind: 'card', file, iconOnly: true} : {kind: 'image', file});
                return;
            }

            // Secure file preview keeps files inside its viewer, and drawing a page needs the file
            // downloaded, so those cases show a card too.
            const canDraw = field.subtype !== 'file' && isPdf(file) && !tooLarge && !enableSecureFilePreview && canDownloadFiles;
            if (!canDraw) {
                show({kind: 'card', file});
                return;
            }

            if (cancelled) {
                return;
            }

            try {
                const path = getLocalFilePathFromFile(serverUrl, file);
                const download = joinDownload(serverUrl, fileId, path);
                leaveDownload = download.leave;
                await download.promise;
                if (cancelled) {
                    return;
                }
                const page = await renderFirstPage(path, innerWidth);
                show({kind: 'pdf', file, page});
            } catch (error) {
                logDebug('apps form preview: PDF page could not be shown', getFullErrorMessage(error));
                show({kind: 'card', file});
            }
        })();

        return () => {
            cancelled = true;
            leaveDownload();
        };
    }, [fileId, width, innerWidth, field.subtype, serverUrl, canDownloadFiles, enableSecureFilePreview]);

    const galleryIdentifier = `apps-form-preview-${field.name}`;
    const openGallery = useCallback((file: FileInfo) => {
        openGalleryAtIndex(galleryIdentifier, 0, [fileToGalleryItem(file)], true);
    }, [galleryIdentifier]);

    const shownFile = 'file' in content ? content.file : undefined;
    const onCardPress = useCallback(() => {
        if (shownFile) {
            openGallery(shownFile);
        }
    }, [shownFile, openGallery]);
    const openPage = useCallback(() => {
        if (shownFile) {
            toggleDownloadAndPreview(shownFile);
        }
    }, [shownFile, toggleDownloadAndPreview]);
    const onPagePress = usePreventDoubleTap(openPage);
    const pressableStyle = useCallback(({pressed}: {pressed: boolean}) => pressed && style.pressed, [style.pressed]);
    const cropStyle = useMemo(() => [style.frame, {maxHeight: field.preview_max_height}], [style.frame, field.preview_max_height]);
    const pageStyle = useMemo(() => (content.kind === 'pdf' ? {width: content.page.width, height: content.page.height} : undefined), [content]);

    if (!fileId) {
        return null;
    }

    let body;
    switch (content.kind) {
        case 'loading':
            body = null;
            break;
        case 'unavailable':
            body = (
                <View style={style.frame}>
                    <FormattedText
                        {...messages.unavailable}
                        style={style.unavailable}
                        testID={`${testID}.unavailable`}
                    />
                </View>
            );
            break;
        case 'card':
            body = (
                <View testID={`${testID}.card`}>
                    <File
                        asCard={true}
                        canDownloadFiles={canDownloadFiles}
                        enableSecureFilePreview={enableSecureFilePreview}
                        file={content.file}
                        galleryIdentifier={galleryIdentifier}
                        iconOnly={content.iconOnly}
                        index={0}
                        inViewPort={true}
                        nonVisibleImagesCount={0}
                        onPress={onCardPress}
                        updateFileForGallery={noop}
                        wrapperWidth={width}
                    />
                </View>
            );
            break;
        case 'image':
            body = (
                <PreviewImage
                    file={content.file}
                    fileId={fileId}
                    galleryIdentifier={galleryIdentifier}
                    maxHeight={field.preview_max_height}
                    onPress={openGallery}
                    testID={testID}
                    width={innerWidth}
                />
            );
            break;
        case 'pdf':
            body = (
                <Pressable
                    onPress={onPagePress}
                    style={pressableStyle}
                    accessibilityRole='button'
                    accessibilityLabel={intl.formatMessage(messages.open, {name: content.file.name})}
                >
                    <View
                        style={cropStyle}
                        testID={`${testID}.crop`}
                    >
                        <Image
                            source={content.page.uri}
                            style={pageStyle}
                            testID={`${testID}.page`}
                        />
                    </View>
                </Pressable>
            );
            break;
    }

    return (
        <View
            style={style.container}
            onLayout={onLayout}
            testID={testID}
        >
            {Boolean(field.label) && <Text style={style.label}>{field.label}</Text>}
            <GalleryInit galleryIdentifier={galleryIdentifier}>
                {body}
            </GalleryInit>
            {field.description ? (
                <View
                    style={style.description}
                    testID={`${testID}.description`}
                >
                    <Markdown
                        value={field.description}
                        baseTextStyle={style.descriptionText}
                        location={Screens.APPS_FORM}
                        disableAtMentions={true}
                        theme={theme}
                    />
                </View>
            ) : null}
        </View>
    );
};

type PreviewImageProps = {
    file: FileInfo;
    fileId: string;
    galleryIdentifier: string;
    maxHeight?: number;
    onPress: (file: FileInfo) => void;
    testID: string;
    width: number;
};

// An image at its natural size, scaled down only to fit, and cropped to maxHeight.
const PreviewImage = ({file, fileId, galleryIdentifier, maxHeight, onPress, testID, width}: PreviewImageProps) => {
    const theme = useTheme();
    const intl = useIntl();
    const serverUrl = useServerUrl();
    const style = getStyleSheet(theme);
    const handlePress = useCallback(() => onPress(file), [file, onPress]);
    const {styles, onGestureEvent, ref} = useGalleryItem(galleryIdentifier, 0, handlePress);

    const imageWidth = Math.min(file.width || width, width);
    const imageHeight = file.width && file.height ? imageWidth * (file.height / file.width) : imageWidth;
    const imageUri = file.has_preview_image ? buildFilePreviewUrl(serverUrl, fileId) : buildFileUrl(serverUrl, fileId, file.update_at);
    const frameStyle = useMemo(() => [styles, style.frame, style.imageFrame, {maxHeight}], [styles, style.frame, style.imageFrame, maxHeight]);
    const imageStyle = useMemo(() => ({width: imageWidth, height: imageHeight}), [imageWidth, imageHeight]);

    return (
        <TouchableWithoutFeedback
            onPress={onGestureEvent}
            accessibilityRole='button'
            accessibilityLabel={intl.formatMessage(messages.open, {name: file.name})}
            testID={`${testID}.image`}
        >
            <Animated.View style={frameStyle}>
                <ProgressiveImage
                    id={fileId}
                    forwardRef={ref}
                    imageUri={imageUri}
                    style={imageStyle}
                    contentFit='contain'
                    onError={noop}
                    theme={theme}
                />
            </Animated.View>
        </TouchableWithoutFeedback>
    );
};

export default AppsFormPreview;
