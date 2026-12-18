// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {type ReactElement, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {DeviceEventEmitter, type ListRenderItemInfo, Platform, type StyleProp, StyleSheet, type ViewStyle, type NativeSyntheticEvent, type NativeScrollEvent, type ViewToken, useWindowDimensions} from 'react-native';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import {KeyboardState, useAnimatedKeyboard} from 'react-native-keyboard-controller';
import Animated, {scrollTo, useAnimatedProps, useAnimatedReaction, useAnimatedStyle, type AnimatedStyle} from 'react-native-reanimated';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {scheduleOnRN, scheduleOnUI} from 'react-native-worklets';

import {removePost} from '@actions/local/post';
import {fetchPostThread, refreshPostsForChannel} from '@actions/remote/post';
import CombinedUserActivity from '@components/post_list/combined_user_activity';
import DateSeparator from '@components/post_list/date_separator';
import NewMessagesLine from '@components/post_list/new_message_line';
import Post from '@components/post_list/post';
import ThreadOverview from '@components/post_list/thread_overview';
import {Events, Screens} from '@constants';
import {PostTypes} from '@constants/post';
import {useKeyboardState} from '@context/keyboard_state';
import {PostConfigProvider} from '@context/post_config';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {useDefaultHeaderHeight} from '@hooks/header';
import {useClearViewableItemsOnUnmount} from '@hooks/in_viewport';
import {useInputAccessoryViewGesture} from '@hooks/use_input_accessory_view_gesture';
import PostListPerformance from '@utils/performance/post_list_performance';
import {getDateForDateLine, preparePostList} from '@utils/post_list';
import {emitPostsInViewport} from '@utils/post_list/viewport';
import {getTimezone} from '@utils/user';

import {INITIAL_BATCH_TO_RENDER, SCROLL_POSITION_CONFIG, VIEWABILITY_CONFIG} from './config';
import MoreMessages from './more_messages';
import ScrollToEndView from './scroll_to_end_view';

import type {PostListItem, PostListOtherItem, ViewableItemsChanged, ViewableItemsChangedListenerEvent} from '@typings/components/post_list';
import type PostModel from '@typings/database/models/servers/post';
import type UserModel from '@typings/database/models/servers/user';
import type {AvailableScreens} from '@typings/screens/navigation';

type Props = {
    appsEnabled: boolean;
    mmBlocksEnabled: boolean;
    channelId: string;
    contentContainerStyle?: StyleProp<AnimatedStyle<ViewStyle>>;
    currentUser: UserModel;
    customEmojiNames: string[];
    disablePullToRefresh?: boolean;
    highlightedId?: PostModel['id'];
    highlightPinnedOrSaved?: boolean;
    isCRTEnabled?: boolean;
    isPostAcknowledgementEnabled?: boolean;
    lastViewedAt: number;
    location: AvailableScreens;

    // How far below the header the new messages pill must at least sit, to clear anything floating over the list.
    moreMessagesMinTop?: number;
    onEndReached?: () => void;
    onViewableItemsChanged?: (viewableItems: ViewToken[]) => void;
    posts: PostModel[];
    rootId?: string;
    shouldRenderReplyButton?: boolean;
    shouldShowJoinLeaveMessages: boolean;
    showMoreMessages?: boolean;
    showNewMessageLine?: boolean;
    footer?: ReactElement;
    header?: ReactElement;
    testID: string;
    currentCallBarVisible?: boolean;
    savedPostIds: Set<string>;
    isChannelAutotranslated: boolean;
}

type onScrollEndIndexListenerEvent = (endIndex: number) => void;

type ScrollIndexFailed = {
    index: number;
    highestMeasuredFrameIndex: number;
    averageItemLength: number;
};

const CONTENT_OFFSET_THRESHOLD = 160;

const isAndroid = Platform.OS === 'android';

export const keyExtractor = (item: PostListItem | PostListOtherItem) => (item.type === 'post' ? item.value.currentPost.id : item.value);

const styles = StyleSheet.create({
    flex: {
        flex: 1,
    },
    container: {
        flex: 1,
    },
});

const PostList = ({
    appsEnabled,
    mmBlocksEnabled,
    channelId,
    currentUser,
    customEmojiNames,
    disablePullToRefresh,
    footer,
    header,
    highlightedId,
    highlightPinnedOrSaved = true,
    isCRTEnabled,
    isPostAcknowledgementEnabled,
    lastViewedAt,
    location,
    moreMessagesMinTop = 0,
    onEndReached,
    onViewableItemsChanged: onViewableItemsChangedProp,
    posts,
    rootId,
    shouldRenderReplyButton = true,
    shouldShowJoinLeaveMessages,
    showMoreMessages,
    showNewMessageLine = true,
    testID,
    savedPostIds,
    isChannelAutotranslated,
}: Props) => {
    const firstIdInPosts = posts[0]?.id;
    const {panGesture: emojiPickerGesture} = useInputAccessoryViewGesture();
    const insets = useSafeAreaInsets();
    const defaultHeaderHeight = useDefaultHeaderHeight();
    const {fontScale} = useWindowDimensions();

    // Derive values from currentUser
    const currentUserId = currentUser.id;
    const currentUsername = currentUser.username;
    const currentTimezone = useMemo(() => getTimezone(currentUser.timezone), [currentUser.timezone]);

    // CRITICAL: Destructure to avoid passing entire context (which contains refs) to worklets
    const {stateContext, onScroll: onScrollProp, postInputContainerHeight, listRef, isEmojiSearchFocused, resizeList} = useKeyboardState();
    const {
        scrollOffset: scrollOffsetShared,
        scrollPosition: scrollPositionShared,
        postInputTranslateY,
        postInputContainerHeight: postInputContainerHeightShared,
    } = stateContext;

    useAnimatedReaction(
        () => ({
            scrollOffset: scrollOffsetShared.value,
            scrollPosition: scrollPositionShared.value,
            isReconcilerPaused: stateContext.isReconcilerPaused.value,
        }),
        (current, previous) => {
            'worklet';

            // Skip scroll compensation if reconciler is paused
            // This allows exit actions to manually adjust scrollPosition without interference
            if (resizeList || current.isReconcilerPaused || !listRef) {
                return;
            }

            // Trigger scroll compensation if EITHER scrollOffset or scrollPosition changed
            // This ensures we continuously adjust scroll as contentInset changes during keyboard animation
            const offsetChanged = previous === null || Math.abs(current.scrollOffset - (previous?.scrollOffset || 0)) > 0.5;

            if (!offsetChanged) {
                return;
            }

            // scrollTo runs on the UI thread — avoids scheduleOnRN latency which causes
            // the scroll compensation to land after the animation completes on New Architecture.
            scrollTo(listRef, 0, -current.scrollOffset + current.scrollPosition, false);
        },
        [listRef, resizeList],
    );

    const onScrollEndIndexListener = useRef<onScrollEndIndexListenerEvent | undefined>(undefined);
    const onViewableItemsChangedListener = useRef<ViewableItemsChangedListenerEvent | undefined>(undefined);
    const scrolledToHighlighted = useRef(false);
    const initialRenderTracked = useRef(false);
    const viewableItemsDebounceTimer = useRef<NodeJS.Timeout | null>(null);
    const viewportFrame = useRef<number | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [showScrollToEndBtn, setShowScrollToEndBtn] = useState(false);
    const [lastPostId, setLastPostId] = useState<string | undefined>(firstIdInPosts);

    const [progressViewOffset, setProgressViewOffset] = useState(postInputContainerHeight);
    const theme = useTheme();

    // Cancel a pending viewport write so it can't re-add the entry the hook below clears on unmount
    useEffect(() => () => {
        if (viewportFrame.current !== null) {
            cancelAnimationFrame(viewportFrame.current);
        }
    }, []);
    useClearViewableItemsOnUnmount(location);
    const serverUrl = useServerUrl();
    const {state} = useAnimatedKeyboard();

    useAnimatedReaction(
        () => {
            return {
                state: state.value,
            };
        },
        ({state: kbState}) => {
            if (!resizeList && !isAndroid && (kbState === KeyboardState.CLOSED || kbState === KeyboardState.OPEN)) {
                const translateY = postInputTranslateY.value;
                const containerHeight = postInputContainerHeightShared.value;
                const offset = containerHeight + translateY;
                scheduleOnRN(setProgressViewOffset, offset);
            }
        },
        [],
    );

    // Progressive loading: start with 10 items, then add the rest after initial render
    // The remaining posts are loaded in trackInitialRenderMetrics when viewable items are detected
    const [showAllPosts, setShowAllPosts] = useState(false);

    const {orderedPosts, initialIndex} = useMemo(() => {
        const result = preparePostList(posts, lastViewedAt, showNewMessageLine, currentUserId, currentUsername, shouldShowJoinLeaveMessages, currentTimezone, location === Screens.THREAD, savedPostIds);
        const unreadIndex = result.findIndex((i) => i.type === 'start-of-new-messages');

        let postsToShow = result;
        if (!showAllPosts) {
            postsToShow = result.slice(0, INITIAL_BATCH_TO_RENDER);
        }

        return {
            orderedPosts: postsToShow,
            initialIndex: unreadIndex,
        };
    }, [posts, lastViewedAt, showNewMessageLine, currentUserId, currentUsername, shouldShowJoinLeaveMessages, currentTimezone, location, savedPostIds, showAllPosts]);

    const isNewMessage = lastPostId ? firstIdInPosts !== lastPostId : false;

    const scrollToEnd = useCallback(() => {
        if (listRef) {
            scheduleOnUI(() => {
                scrollTo(listRef, 0, resizeList ? 0 : -postInputTranslateY.value, true);
            });
        }
        setShowScrollToEndBtn(false);

    }, [listRef, postInputTranslateY, resizeList]);

    useEffect(() => {
        const scrollToBottom = (screen: string) => {
            if (screen === location) {
                const scrollToBottomTimer = setTimeout(() => {
                    scrollToEnd();
                    clearTimeout(scrollToBottomTimer);
                }, 400);
            }
        };

        const scrollBottomListener = DeviceEventEmitter.addListener(Events.POST_LIST_SCROLL_TO_BOTTOM, scrollToBottom);

        return () => {
            scrollBottomListener.remove();
        };
    }, [location, scrollToEnd]);

    // Performance tracking: Start ONLY when channel/thread changes (not on post updates)
    useEffect(() => {
        // Start tracking for this NEW channel/thread
        PostListPerformance.startInitialRender(channelId, rootId, posts.length);
        initialRenderTracked.current = false;

        // Reset showAllPosts when channel/thread changes to enable progressive loading for new channel
        setShowAllPosts(false);

        return () => {
            // Print summary when switching away from this channel/thread
            PostListPerformance.printSummary(channelId, rootId);
            PostListPerformance.clearMetrics(channelId, rootId);
        };

        // ONLY channelId and rootId - NOT posts.length!
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [channelId, rootId]);

    const onRefresh = useCallback(async () => {
        if (disablePullToRefresh) {
            return;
        }
        setRefreshing(true);
        if (location === Screens.CHANNEL && channelId) {
            await refreshPostsForChannel(serverUrl, channelId, orderedPosts.length === 0);
        } else if (location === Screens.THREAD && rootId) {
            const options: FetchPaginatedThreadOptions = {};
            const lastPost = posts[0];
            if (lastPost) {
                options.fromCreateAt = lastPost.createAt;
                options.fromPost = lastPost.id;
                options.direction = 'down';
            }
            await fetchPostThread(serverUrl, rootId, options);
        }
        const removalPromises = posts.
            filter((post) => post.type === PostTypes.EPHEMERAL).
            map((post) => removePost(serverUrl, post));
        await Promise.all(removalPromises);
        setRefreshing(false);
    }, [disablePullToRefresh, location, channelId, rootId, posts, serverUrl, orderedPosts.length]);

    const scrollToIndex = useCallback((index: number, animated = true, applyOffset = true) => {
        if (index < 0 || !listRef?.current) {
            return;
        }

        listRef.current.scrollToIndex({
            animated,
            index,
            viewOffset: applyOffset ? -(insets.top + defaultHeaderHeight) : 0,
            viewPosition: 1, // 0 is at bottom
        });
    }, [defaultHeaderHeight, insets.top, listRef]);

    const internalOnScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const {y} = event.nativeEvent.contentOffset;
        const isThresholdReached = y > CONTENT_OFFSET_THRESHOLD;

        if (isThresholdReached !== showScrollToEndBtn) {
            setShowScrollToEndBtn(isThresholdReached);
        }

        if (!y && lastPostId !== firstIdInPosts) {
            setLastPostId(firstIdInPosts);
        }
    }, [firstIdInPosts, lastPostId, showScrollToEndBtn]);

    const onScrollToIndexFailed = useCallback((info: ScrollIndexFailed) => {
        const index = Math.min(info.highestMeasuredFrameIndex, info.index);

        if (!highlightedId) {
            if (onScrollEndIndexListener.current) {
                onScrollEndIndexListener.current(index);
            }
            scrollToIndex(index);
        }
    }, [highlightedId, scrollToIndex]);

    const trackInitialRenderMetrics = useCallback((viewableItems: ViewToken[]) => {
        if (initialRenderTracked.current) {
            return; // Already tracked
        }

        // Count posts that are viewable in viewport (excludes date separators, etc.)
        const viewablePostCount = viewableItems.filter((viewToken) => {
            const item = viewToken.item as PostListItem | PostListOtherItem;
            return item.type === 'post' || item.type === 'user-activity';
        }).length;

        // Only track when we actually have viewable posts
        if (viewablePostCount > 0 || viewableItems.length === 0) {
            initialRenderTracked.current = true;

            // initialNumToRender is how many items FlatList actually renders initially
            const initialNumRendered = INITIAL_BATCH_TO_RENDER; // 10 items as per config

            PostListPerformance.endInitialRender(channelId, rootId, initialNumRendered, viewablePostCount);

            // Progressive loading: Now that initial render is complete and tracked, load remaining posts
            if (!showAllPosts) {
                setShowAllPosts(true);
            }
        }
    }, [channelId, rootId, showAllPosts]);

    const onViewableItemsChanged = useCallback(({viewableItems}: ViewableItemsChanged) => {
        // Performance tracking: End initial render when posts become viewable
        // Debounce to wait for viewable items to stabilize (FlatList renders in batches)
        if (!initialRenderTracked.current && viewableItems.length > 0) {
            // Clear any existing timer
            if (viewableItemsDebounceTimer.current) {
                clearTimeout(viewableItemsDebounceTimer.current);
            }

            // Set a timer to track metrics after viewable items stabilize
            viewableItemsDebounceTimer.current = setTimeout(() => {
                trackInitialRenderMetrics(viewableItems);
            }, 250); // 250ms debounce
        }

        if (!viewableItems.length) {
            return;
        }

        if (viewportFrame.current !== null) {
            cancelAnimationFrame(viewportFrame.current);
        }
        viewportFrame.current = requestAnimationFrame(() => {
            viewportFrame.current = null;
            emitPostsInViewport(location, viewableItems);
        });

        onViewableItemsChangedProp?.(viewableItems);

        if (onViewableItemsChangedListener.current) {
            onViewableItemsChangedListener.current(viewableItems);
        }
    }, [location, onViewableItemsChangedProp, trackInitialRenderMetrics]);

    const registerScrollEndIndexListener = useCallback((listener: onScrollEndIndexListenerEvent) => {
        onScrollEndIndexListener.current = listener;
        const removeListener = () => {
            onScrollEndIndexListener.current = undefined;
        };

        return removeListener;
    }, []);

    const registerViewableItemsListener = useCallback((listener: ViewableItemsChangedListenerEvent) => {
        onViewableItemsChangedListener.current = listener;
        const removeListener = () => {
            onViewableItemsChangedListener.current = undefined;
        };

        return removeListener;
    }, []);

    const renderItem = useCallback(({item}: ListRenderItemInfo<PostListItem | PostListOtherItem>) => {
        // refresh cached text measurements on a type size change while keeping the list and its cell anchors mounted.
        const rowKey = `${keyExtractor(item)}:${fontScale}`;
        switch (item.type) {
            case 'start-of-new-messages':
                return (
                    <NewMessagesLine
                        key={rowKey}
                        theme={theme}
                        testID={`${testID}.new_messages_line`}
                    />
                );
            case 'date':
                return (
                    <DateSeparator
                        key={rowKey}
                        date={getDateForDateLine(item.value)}
                        timezone={currentTimezone}
                    />
                );
            case 'thread-overview':
                return (
                    <ThreadOverview
                        key={rowKey}
                        rootId={rootId!}
                        testID={`${testID}.thread_overview`}
                    />
                );
            case 'user-activity': {
                const postProps = {
                    currentUsername,
                    postId: item.value,
                    location,
                    style: styles.container,
                    testID: `${testID}.combined_user_activity`,
                    showJoinLeave: shouldShowJoinLeaveMessages,
                    theme,
                };

                return (
                    <CombinedUserActivity
                        {...postProps}
                        key={rowKey}
                    />);
            }
            default: {
                const post = item.value.currentPost;
                const {isSaved, nextPost, previousPost} = item.value;
                const skipSavedHeader = (location === Screens.THREAD && post.id === rootId);
                const postProps = {
                    appsEnabled,
                    mmBlocksEnabled,
                    currentUser,
                    customEmojiNames,
                    isCRTEnabled,
                    isPostAcknowledgementEnabled,
                    highlight: highlightedId === post.id,
                    highlightPinnedOrSaved,
                    isSaved,
                    location,
                    nextPost,
                    post,
                    previousPost,
                    rootId,
                    shouldRenderReplyButton,
                    skipSavedHeader,
                    testID: `${testID}.post`,
                    isChannelAutotranslated,
                };

                return (
                    <Post
                        {...postProps}
                        key={rowKey}
                    />
                );
            }
        }
    }, [appsEnabled, mmBlocksEnabled, currentTimezone, currentUser, currentUsername, customEmojiNames, fontScale, highlightPinnedOrSaved, highlightedId, isCRTEnabled, isChannelAutotranslated, isPostAcknowledgementEnabled, location, rootId, shouldRenderReplyButton, shouldShowJoinLeaveMessages, testID, theme]);

    useEffect(() => {
        const t = setTimeout(() => {
            if (highlightedId && orderedPosts && !scrolledToHighlighted.current) {
                scrolledToHighlighted.current = true;
                // eslint-disable-next-line max-nested-callbacks
                const index = orderedPosts.findIndex((p) => p.type === 'post' && p.value.currentPost.id === highlightedId);
                if (index >= 0 && listRef?.current) {
                    listRef.current?.scrollToIndex({
                        animated: true,
                        index,
                        viewOffset: 0,
                        viewPosition: 0.5, // 0 is at bottom
                    });
                }
            }
        }, 500);

        return () => clearTimeout(t);

    // - listRef is a ref (stable reference, doesn't need to be in deps)
    // - scrolledToHighlighted is a ref (stable reference, doesn't need to be in deps)
    // - We only need to re-run when the posts list changes or the highlighted post changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [orderedPosts, highlightedId]);

    const contentContainerStyleWithMargin = useMemo(() => ({
        marginTop: resizeList || location === Screens.PERMALINK ? 0 : postInputContainerHeight,
    }), [location, postInputContainerHeight, resizeList]);

    const animatedProps = useAnimatedProps(
        () => {
            return {
                contentInset: {
                    top: Math.max(postInputTranslateY.value, 0),
                },
            };
        },
        [],
    );

    const listSpacing = useAnimatedStyle(() => {
        // a resized inverted list keeps its native offset as the keyboard and composer
        // grow. this keeps the latest reply visible without forcing readers to the end.
        if (resizeList) {
            return {marginBottom: Math.max(postInputTranslateY.value, 0) + postInputContainerHeightShared.value};
        }

        if (isAndroid) {
            return {
                marginBottom: Math.max(postInputTranslateY.value, 0),
            };
        }
        return {};
    });

    const nativeGesture = Gesture.Native();
    const composedGesture = emojiPickerGesture ? Gesture.Simultaneous(nativeGesture, emojiPickerGesture) : nativeGesture;

    return (
        <>
            <PostConfigProvider>
                <Animated.View
                    style={[styles.flex, listSpacing]}
                    testID={`${testID}.viewport`}
                >
                    <GestureDetector gesture={composedGesture}>
                        <Animated.FlatList
                            animatedProps={resizeList ? undefined : animatedProps}
                            automaticallyAdjustContentInsets={false}
                            contentInsetAdjustmentBehavior='never'
                            contentContainerStyle={contentContainerStyleWithMargin}
                            data={orderedPosts}
                            keyboardDismissMode={isEmojiSearchFocused ? 'none' : 'interactive'}
                            keyboardShouldPersistTaps='handled'
                            keyExtractor={keyExtractor}
                            initialNumToRender={INITIAL_BATCH_TO_RENDER}
                            maxToRenderPerBatch={5}
                            updateCellsBatchingPeriod={100}
                            ListHeaderComponent={header}
                            ListFooterComponent={footer}
                            onEndReached={onEndReached}
                            onEndReachedThreshold={0.9}
                            onMomentumScrollEnd={internalOnScroll}
                            onScroll={resizeList ? undefined : onScrollProp}
                            onScrollToIndexFailed={onScrollToIndexFailed}
                            onViewableItemsChanged={onViewableItemsChanged}
                            viewabilityConfig={VIEWABILITY_CONFIG}
                            progressViewOffset={resizeList ? 0 : progressViewOffset}
                            ref={listRef}
                            renderItem={renderItem}
                            testID={`${testID}.flat_list`}
                            inverted={true}
                            refreshing={refreshing}
                            onRefresh={onRefresh}
                            maintainVisibleContentPosition={SCROLL_POSITION_CONFIG}
                            removeClippedSubviews={true}
                            style={styles.flex}
                            windowSize={10}
                        />
                    </GestureDetector>
                </Animated.View>
            </PostConfigProvider>
            {location !== Screens.PERMALINK &&
            <ScrollToEndView
                onPress={scrollToEnd}
                isNewMessage={isNewMessage}
                showScrollToEndBtn={showScrollToEndBtn}
                location={location}
                testID={'scroll-to-end-view'}
            />
            }
            {showMoreMessages &&
            <MoreMessages
                channelId={channelId}
                isCRTEnabled={isCRTEnabled}
                newMessageLineIndex={initialIndex}
                minTop={moreMessagesMinTop}
                posts={orderedPosts}
                registerScrollEndIndexListener={registerScrollEndIndexListener}
                registerViewableItemsListener={registerViewableItemsListener}
                rootId={rootId}
                scrollToIndex={scrollToIndex}
                theme={theme}
                testID={`${testID}.more_messages_button`}
            />
            }
        </>
    );
};

export default PostList;
