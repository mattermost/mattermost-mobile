// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {useIntl} from 'react-intl';
import {DeviceEventEmitter, Platform, Pressable, StyleSheet, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView, useSafeAreaFrame, useSafeAreaInsets} from 'react-native-safe-area-context';

import {Events} from '@constants';
import {TABLET_SIDEBAR_WIDTH} from '@constants/view';
import {DeviceContext} from '@context/device';
import {useTheme} from '@context/theme';
import usePressableOpacityStyle from '@hooks/use_pressable_opacity';
import Channel from '@screens/channel';
import {ChannelSidebarContext} from '@screens/channel/header/sidebar';
import Categories from '@screens/home/channel_list/categories_list/categories';
import ChannelListHeader from '@screens/home/channel_list/categories_list/header';
import SubHeader from '@screens/home/channel_list/categories_list/subheader';

const MIN_CONVERSATION_WIDTH = 420;
const sidebarEdges = ['top', 'left', 'bottom'] as const;

const styles = StyleSheet.create({
    content: {
        flex: 1,
        flexDirection: 'row',
    },
    sidebar: {
        paddingTop: 10,
    },
    drawer: {
        ...StyleSheet.absoluteFillObject,
        flexDirection: 'row',
        zIndex: 1,
    },
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.32)',
    },
});

function ChannelSidebar() {
    const {left} = useSafeAreaInsets();
    const theme = useTheme();

    return (
        <SafeAreaView
            edges={sidebarEdges}
            style={[styles.sidebar, {width: TABLET_SIDEBAR_WIDTH + left, backgroundColor: theme.sidebarBg}]}
            testID='channel.sidebar'
        >
            <ChannelListHeader/>
            <SubHeader/>
            <Categories
                isTablet={true}
                listHeight={0}
                isSidebar={true}
            />
        </SafeAreaView>
    );
}

export default function ChannelRoute() {
    const {regularWindow, isTablet} = useContext(DeviceContext);
    const {width, height} = useSafeAreaFrame();
    const {left, right} = useSafeAreaInsets();
    const intl = useIntl();
    const [collapsed, setCollapsed] = useState(false);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const backdropStyle = usePressableOpacityStyle(styles.backdrop);

    const canSplit = regularWindow && width > height && width - left - right >= TABLET_SIDEBAR_WIDTH + MIN_CONVERSATION_WIDTH;
    const showDrawer = regularWindow && !canSplit && drawerOpen;
    const toggle = useCallback(() => {
        if (canSplit) {
            setCollapsed((hidden) => !hidden);
        } else {
            DeviceEventEmitter.emit(Events.BLUR_AND_DISMISS_KEYBOARD);
            setDrawerOpen(true);
        }
    }, [canSplit]);
    const close = useCallback(() => setDrawerOpen(false), []);
    const sidebar = useMemo(() => (regularWindow ? {
        expanded: canSplit ? !collapsed : drawerOpen,
        toggle,
    } : undefined), [canSplit, collapsed, drawerOpen, regularWindow, toggle]);

    useEffect(() => {
        if (!showDrawer) {
            close();
            return undefined;
        }

        // search and direct selection both start a channel switch, even when the route stays mounted.
        const listener = DeviceEventEmitter.addListener(Events.CHANNEL_SWITCH, (switching: boolean) => {
            if (switching) {
                close();
            }
        });
        return () => listener.remove();
    }, [showDrawer, close]);

    if (Platform.OS !== 'ios' || isTablet) {
        return <Channel/>;
    }

    // keep the conversation mounted as the list moves between a column and a drawer.
    return (
        <ChannelSidebarContext.Provider value={sidebar}>
            <View style={styles.content}>
                {canSplit && !collapsed && <ChannelSidebar/>}
                <SafeAreaProvider>
                    <Channel/>
                </SafeAreaProvider>
                {showDrawer && (
                    <View
                        accessibilityViewIsModal={true}
                        onAccessibilityEscape={close}
                        style={styles.drawer}
                    >
                        <ChannelSidebar/>
                        <Pressable
                            accessibilityRole='button'
                            accessibilityLabel={intl.formatMessage({id: 'channel_info.close', defaultMessage: 'Close'})}
                            onPress={close}
                            style={backdropStyle}
                            testID='channel.sidebar.close'
                        />
                    </View>
                )}
            </View>
        </ChannelSidebarContext.Provider>
    );
}
