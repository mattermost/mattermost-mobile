// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback} from 'react';
import {defineMessages} from 'react-intl';
import {Platform, type StyleProp, StyleSheet, TouchableOpacity, useWindowDimensions, View, type ViewStyle} from 'react-native';

import {updateThreadFollowing} from '@actions/remote/thread';
import FormattedText from '@components/formatted_text';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {useVerticalBar} from '@hooks/device';
import {usePreventDoubleTap} from '@hooks/utils';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

type Props = {
    isFollowing: boolean;
    teamId: string;
    threadId: string;
};

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        container: {
            borderColor: theme.sidebarHeaderTextColor,
            borderWidth: StyleSheet.hairlineWidth,
            borderRadius: 4,
            paddingVertical: 4.5,
            paddingHorizontal: 10,
            opacity: 0.72,
            ...Platform.select({
                android: {
                    marginRight: 12,
                },
                ios: {
                    right: -4,
                },
            }),
        },
        containerActive: {
            backgroundColor: changeOpacity(theme.sidebarHeaderTextColor, 0.24),
            borderColor: 'transparent',
            opacity: 1,
        },
        nativeButton: {
            borderColor: changeOpacity(theme.linkColor, 0.5),
            borderRadius: 15,
            paddingVertical: 7,
            paddingHorizontal: 12,
            right: 0,
            opacity: 1,
        },
        nativeActive: {
            backgroundColor: changeOpacity(theme.linkColor, 0.12),
            borderColor: 'transparent',
        },
        nativeLabel: {
            color: theme.linkColor,
        },
        text: {
            color: theme.sidebarHeaderTextColor,
            ...typography('Heading', 75),
        },
    };
});

const messages = defineMessages({
    follow: {
        id: 'threads.follow',
        defaultMessage: 'Follow',
    },
    following: {
        id: 'threads.following',
        defaultMessage: 'Following',
    },
});

function ThreadFollow({isFollowing, teamId, threadId}: Props) {
    const theme = useTheme();
    const styles = getStyleSheet(theme);

    const serverUrl = useServerUrl();
    const verticalBar = useVerticalBar();
    const {fontScale} = useWindowDimensions();

    const onPress = usePreventDoubleTap(useCallback(() => {
        updateThreadFollowing(serverUrl, teamId, threadId, !isFollowing, false);
    }, [isFollowing, serverUrl, teamId, threadId]));

    if (!threadId) {
        return null;
    }

    const containerStyle: StyleProp<ViewStyle> = [styles.container];
    let followTextProps = messages.follow;
    if (isFollowing) {
        containerStyle.push(styles.containerActive);
        followTextProps = messages.following;
    }

    if (verticalBar) {
        containerStyle.push(styles.nativeButton, isFollowing && styles.nativeActive);
    }

    const followThreadButtonTestId = isFollowing ? 'thread.following_thread.button' : 'thread.follow_thread.button';

    return (
        <TouchableOpacity
            onPress={onPress}
            testID={followThreadButtonTestId}
        >
            <View style={containerStyle}>
                <FormattedText
                    key={fontScale}
                    {...followTextProps}
                    style={[styles.text, verticalBar && styles.nativeLabel]}
                />
            </View>
        </TouchableOpacity>
    );
}

export default ThreadFollow;
