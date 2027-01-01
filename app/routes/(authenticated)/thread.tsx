// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useNavigation} from 'expo-router';
import {useCallback, useLayoutEffect} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {SafeAreaView} from 'react-native-safe-area-context';

import Header from '@components/navigation_header/header';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {useVerticalBar} from '@hooks/device';
import {useDefaultHeaderHeight} from '@hooks/header';
import {usePropsFromParams} from '@hooks/props_from_params';
import ThreadScreen from '@screens/thread';

import type {NativeStackHeaderProps} from '@react-navigation/native-stack';

const horizontalEdges = ['left', 'right'] as const;

const threadMessages = defineMessages({
    thread: {
        id: 'thread.header.thread',
        defaultMessage: 'Thread',
    },
    threadIn: {
        id: 'thread.header.thread_in',
        defaultMessage: 'in {channelName}',
    },
});

export default function ThreadRoute() {
    const navigation = useNavigation();
    const theme = useTheme();
    const intl = useIntl();
    const serverUrl = useServerUrl();
    const verticalBar = useVerticalBar();
    const defaultHeight = useDefaultHeaderHeight();
    const {channelName, rootId, title: routeTitle} = usePropsFromParams<{channelName: string; rootId: string; title?: string}>();

    const title = routeTitle || intl.formatMessage(threadMessages.thread);
    const subtitle = channelName ? intl.formatMessage(threadMessages.threadIn, {channelName}) : undefined;

    const handleBack = useCallback(() => {
        navigation.goBack();
    }, [navigation]);

    useLayoutEffect(() => {
        if (verticalBar) {
            navigation.setOptions({
                header: undefined,
                headerShown: true,
                headerBackVisible: true,
                headerStyle: {backgroundColor: theme.centerChannelBg},
                headerTitle: subtitle ? `${title} ${subtitle}` : title,
                headerTitleStyle: {color: theme.centerChannelColor},
                headerTintColor: theme.linkColor,
            });
            return;
        }

        navigation.setOptions({
            headerShown: true,
            presentation: 'card',
            headerBackVisible: undefined,
            headerStyle: undefined,
            headerTitle: undefined,
            headerTitleStyle: undefined,
            headerTintColor: undefined,
            header: ({options}: NativeStackHeaderProps) => (
                <SafeAreaView
                    edges={horizontalEdges}
                    style={{backgroundColor: theme.sidebarBg}}
                >
                    <Header
                        defaultHeight={defaultHeight}
                        hasSearch={false}
                        isLargeTitle={false}
                        heightOffset={0}
                        onBackPress={handleBack}
                        rightComponent={options.headerRight?.({canGoBack: true})}
                        subtitle={subtitle}
                        theme={theme}
                        title={title}
                    />
                </SafeAreaView>
            ),
        });
    }, [navigation, defaultHeight, handleBack, subtitle, theme, title, verticalBar]);

    return (
        <ThreadScreen
            rootId={rootId}
            serverUrl={serverUrl}
        />
    );
}
