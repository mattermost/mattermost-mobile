// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {DeviceEventEmitter, type LayoutChangeEvent, StyleSheet} from 'react-native';
import {type Edge, SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';

import {storeLastViewedChannelIdAndServer, removeLastViewedChannelIdAndServer} from '@actions/app/global';
import {fetchPostsForChannel} from '@actions/remote/post';
import FloatingCallContainer from '@calls/components/floating_call_container';
import ChannelAttributesMissingNotice from '@components/channel_attributes_missing_notice';
import {Events, Screens} from '@constants';
import {BOOKMARKS_BAR_HEIGHT, CHANNEL_BANNER_HEIGHT} from '@constants/view';
import {useServerUrl} from '@context/server';
import useAndroidHardwareBackHandler from '@hooks/android_back_handler';
import {useChannelSwitch} from '@hooks/channel_switch';
import {useIsTablet} from '@hooks/device';
import useDidUpdate from '@hooks/did_update';
import {useDefaultHeaderHeight} from '@hooks/header';
import {useTeamSwitch} from '@hooks/team_switch';
import {navigateBack} from '@screens/navigation';
import EphemeralStore from '@store/ephemeral_store';
import {useCurrentScreen} from '@store/navigation_store';

import ChannelContent from './channel_content';
import ChannelHeader from './header';
import useGMasDMNotice from './use_gm_as_dm_notice';

import type PreferenceModel from '@typings/database/models/servers/preference';
import type {ChannelAttributeField} from '@utils/channel_attributes';

type ChannelProps = {
    channelId: string;
    showJoinCallBanner: boolean;
    isInACall: boolean;
    isCallsEnabledInChannel: boolean;
    groupCallsAllowed: boolean;
    showIncomingCalls: boolean;
    isTabletView?: boolean;
    dismissedGMasDMNotice: PreferenceModel[];
    currentUserId: string;
    channelType: ChannelType;
    hasGMasDMFeature: boolean;
    includeBookmarkBar?: boolean;
    includeChannelBanner: boolean;
    scheduledPostCount: number;
    missingAttributeFields: ChannelAttributeField[];
};

const styles = StyleSheet.create({
    flex: {
        flex: 1,
    },
});

const FLOATING_TOP_MARGIN = 8;

const Channel = ({
    channelId,
    showJoinCallBanner,
    isInACall,
    isCallsEnabledInChannel,
    groupCallsAllowed,
    showIncomingCalls,
    isTabletView,
    dismissedGMasDMNotice,
    channelType,
    currentUserId,
    hasGMasDMFeature,
    includeBookmarkBar,
    includeChannelBanner,
    scheduledPostCount,
    missingAttributeFields,
}: ChannelProps) => {
    useGMasDMNotice(currentUserId, channelType, dismissedGMasDMNotice, hasGMasDMFeature);
    const isTablet = useIsTablet();
    const insets = useSafeAreaInsets();
    const [shouldRenderPosts, setShouldRenderPosts] = useState(false);
    const switchingTeam = useTeamSwitch();
    const switchingChannels = useChannelSwitch();
    const defaultHeight = useDefaultHeaderHeight();
    const [containerHeight, setContainerHeight] = useState(0);
    const [floatingCallHeight, setFloatingCallHeight] = useState(0);
    const [noticeHeight, setNoticeHeight] = useState(0);
    const serverUrl = useServerUrl();
    const shouldRender = !switchingTeam && !switchingChannels && shouldRenderPosts && Boolean(channelId);
    const currentScreen = useCurrentScreen();
    const isVisible = useMemo(() => {
        if (isTablet) {
            return currentScreen === Screens.CHANNEL_LIST;
        }

        return currentScreen === Screens.CHANNEL;
    }, [currentScreen, isTablet]);

    const safeAreaViewEdges: Edge[] = useMemo(() => {
        if (isTablet) {
            return ['left', 'right'];
        }
        return ['left', 'right', 'bottom'];
    }, [isTablet]);

    useAndroidHardwareBackHandler(Screens.CHANNEL, navigateBack);

    useEffect(() => {
        const listener = DeviceEventEmitter.addListener(Events.POST_DELETED_FOR_CHANNEL, ({serverUrl: url, channelId: id}) => {
            if (serverUrl === url && channelId === id) {
                fetchPostsForChannel(serverUrl, channelId, false, true);
            }
        });
        return () => listener.remove();
    }, [serverUrl, channelId]);

    const marginTop = defaultHeight + (isTablet ? 0 : -insets.top);
    useEffect(() => {
        // This is done so that the header renders
        // and the screen does not look totally blank
        const raf = requestAnimationFrame(() => {
            setShouldRenderPosts(Boolean(channelId));
        });

        // This is done to give time to the WS event
        const t = setTimeout(() => {
            EphemeralStore.removeSwitchingToChannel(channelId);
        }, 500);

        storeLastViewedChannelIdAndServer(channelId);

        return () => {
            cancelAnimationFrame(raf);
            clearTimeout(t);
            removeLastViewedChannelIdAndServer();
            EphemeralStore.removeSwitchingToChannel(channelId);
        };
    }, [channelId]);

    const onLayout = useCallback((e: LayoutChangeEvent) => {
        setContainerHeight(e.nativeEvent.layout.height);
    }, []);

    const onFloatingCallLayout = useCallback((e: LayoutChangeEvent) => {
        setFloatingCallHeight(e.nativeEvent.layout.height);
    }, []);

    const showFloatingCallContainer = showJoinCallBanner || isInACall || showIncomingCalls;

    // A hidden call container has no height; a stale one would misplace the notice when it comes back.
    useDidUpdate(() => {
        if (!showFloatingCallContainer) {
            setFloatingCallHeight(0);
        }
    }, [showFloatingCallContainer]);

    // Until the call container is measured the notice would draw over it for a frame.
    const waitingForCallHeight = showFloatingCallContainer && floatingCallHeight === 0;

    // Same top as the floating call container: under the header and whichever bars sit below it.
    const floatingTop = defaultHeight + (includeBookmarkBar ? BOOKMARKS_BAR_HEIGHT : 0) + (includeChannelBanner ? CHANNEL_BANNER_HEIGHT : 0) + FLOATING_TOP_MARGIN;
    const noticeTop = showFloatingCallContainer ? floatingTop + floatingCallHeight + FLOATING_TOP_MARGIN : floatingTop;

    // The new messages pill sits below the header, ignoring the bars under it, and already moves
    // down for the call bar. This keeps it below the notice, which already sits below the call bar.
    const moreMessagesMinTop = noticeHeight ? (noticeTop + noticeHeight) - defaultHeight : 0;

    // The post list starts at its margin, below the channel banner when there is one (the banner
    // takes space in the layout; the bookmarks bar floats over the list). Pushing the list's oldest
    // content below the notice keeps it readable once scrolled to the top.
    const postListTop = marginTop + (includeChannelBanner ? CHANNEL_BANNER_HEIGHT : 0);
    const postListTopInset = noticeHeight ? (noticeTop + noticeHeight + FLOATING_TOP_MARGIN) - postListTop : 0;

    return (
        <SafeAreaView
            style={styles.flex}
            edges={safeAreaViewEdges}
            testID='channel.screen'
            onLayout={onLayout}
        >
            <ChannelHeader
                channelId={channelId}
                callsEnabledInChannel={isCallsEnabledInChannel}
                groupCallsAllowed={groupCallsAllowed}
                isTabletView={isTabletView}
                shouldRenderBookmarks={shouldRender}
                shouldRenderChannelBanner={includeChannelBanner}
            />
            {shouldRender && (
                <ChannelContent
                    channelId={channelId}
                    marginTop={marginTop}
                    scheduledPostCount={scheduledPostCount}
                    containerHeight={containerHeight}
                    enabled={isVisible}
                    moreMessagesMinTop={moreMessagesMinTop}
                    postListTopInset={postListTopInset}
                />
            )}
            {shouldRender && !waitingForCallHeight && missingAttributeFields.length > 0 &&
            <ChannelAttributesMissingNotice
                channelId={channelId}
                fields={missingAttributeFields}
                groupCallsAllowed={groupCallsAllowed}
                top={noticeTop}
                onHeightChange={setNoticeHeight}
            />
            }
            {showFloatingCallContainer && shouldRender &&
            <FloatingCallContainer
                channelId={channelId}
                showJoinCallBanner={showJoinCallBanner}
                showIncomingCalls={showIncomingCalls}
                isInACall={isInACall}
                includeBookmarkBar={includeBookmarkBar}
                includeChannelBanner={includeChannelBanner}
                onLayout={onFloatingCallLayout}
            />
            }
        </SafeAreaView>
    );
};

export default Channel;
