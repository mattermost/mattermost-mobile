// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {View} from 'react-native';

import {getStatusColors} from '@utils/message_attachment';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {secureGetFromRecord} from '@utils/types';
import {isValidUrl} from '@utils/url';

import AttachmentActions from './attachment_actions';
import AttachmentAuthor from './attachment_author';
import AttachmentFields from './attachment_fields';
import AttachmentFooter from './attachment_footer';
import AttachmentImage from './attachment_image';
import AttachmentPreText from './attachment_pretext';
import AttachmentText from './attachment_text';
import AttachmentThumbnail from './attachment_thumbnail';
import AttachmentTitle from './attachment_title';

import type {AvailableScreens} from '@typings/screens/navigation';

type Props = {
    attachment: MessageAttachment;
    channelId: string;
    layoutWidth?: number;
    location: AvailableScreens;
    metadata?: PostMetadata | null;
    postId: string;
    theme: Theme;
}

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        container: {
            borderBottomColor: changeOpacity(theme.centerChannelColor, 0.15),
            borderRightColor: changeOpacity(theme.centerChannelColor, 0.15),
            borderTopColor: changeOpacity(theme.centerChannelColor, 0.15),
            borderBottomWidth: 1,
            borderRightWidth: 1,
            borderTopWidth: 1,
            marginTop: 5,
            padding: 12,
        },
        border: {
            borderLeftColor: changeOpacity(theme.linkColor, 0.6),
            borderLeftWidth: 3,
        },
        message: {
            color: theme.centerChannelColor,
            fontSize: 15,
            lineHeight: 20,
        },
    };
});

export default function MessageAttachment({attachment, channelId, layoutWidth, location, metadata, postId, theme}: Props) {
    const style = getStyleSheet(theme);
    const horizontalInset = (2 * style.container.padding) + style.border.borderLeftWidth + style.container.borderRightWidth;
    const contentWidth = layoutWidth ? Math.max(0, layoutWidth - horizontalInset) : undefined;
    const STATUS_COLORS = getStatusColors(theme);
    let borderStyle;
    if (attachment.color) {
        if (attachment.color[0] === '#') {
            borderStyle = {borderLeftColor: attachment.color};
        } else if (secureGetFromRecord(STATUS_COLORS, attachment.color)) {
            borderStyle = {borderLeftColor: STATUS_COLORS[attachment.color]};
        }
    }

    return (
        <>
            <AttachmentPreText
                baseTextStyle={style.message}
                channelId={channelId}
                location={location}
                metadata={metadata}
                theme={theme}
                value={attachment.pretext}
            />
            <View style={[style.container, style.border, borderStyle]}>
                {Boolean(attachment.author_icon || attachment.author_name) &&
                <AttachmentAuthor
                    icon={attachment.author_icon}
                    link={attachment.author_link}
                    name={attachment.author_name}
                    theme={theme}
                />
                }
                {Boolean(attachment.title) &&
                <AttachmentTitle
                    channelId={channelId}
                    location={location}
                    link={attachment.title_link}
                    theme={theme}
                    value={attachment.title}
                />
                }
                {Boolean(attachment.thumb_url) && isValidUrl(attachment.thumb_url) &&
                <AttachmentThumbnail uri={attachment.thumb_url!}/>
                }
                {Boolean(attachment.text) &&
                <AttachmentText
                    baseTextStyle={style.message}
                    channelId={channelId}
                    location={location}
                    hasThumbnail={Boolean(attachment.thumb_url)}
                    metadata={metadata}
                    value={attachment.text}
                    theme={theme}
                />
                }
                {Boolean(attachment.fields?.length) &&
                <AttachmentFields
                    baseTextStyle={style.message}
                    channelId={channelId}
                    location={location}
                    fields={attachment.fields!}
                    metadata={metadata}
                    theme={theme}
                />
                }
                {Boolean(attachment.footer) &&
                <AttachmentFooter
                    icon={attachment.footer_icon}
                    text={attachment.footer!}
                    theme={theme}
                />
                }
                {Boolean(attachment.actions && attachment.actions.length) &&
                <AttachmentActions
                    actions={attachment.actions!}
                    postId={postId}
                    theme={theme}
                    location={location}
                />
                }
                {attachment.image_url && Boolean(metadata?.images?.[attachment.image_url]) &&
                    <AttachmentImage
                        imageUrl={attachment.image_url}
                        imageMetadata={metadata!.images![attachment.image_url]!}
                        layoutWidth={contentWidth}
                        location={location}
                        postId={postId}
                        theme={theme}
                    />
                }
            </View>
        </>
    );
}
