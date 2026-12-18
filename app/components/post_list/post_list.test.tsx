// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {type ComponentProps} from 'react';
import {DeviceEventEmitter, Dimensions, Platform} from 'react-native';
import {scrollTo} from 'react-native-reanimated';

import * as localPostFunctions from '@actions/local/post';
import * as postFunctions from '@actions/remote/post';
import {Events, Screens} from '@constants';
import {KeyboardStateProvider, useKeyboardState} from '@context/keyboard_state';
import {act, waitFor, renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import PostList from './post_list';

jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    ...jest.requireActual('react-native-reanimated'),
    scrollTo: jest.fn(),
}));
jest.mock('@components/post_list/post', () => 'Post');
jest.mock('@components/post_list/thread_overview', () => 'ThreadOverview');
jest.mock('@components/post_list/more_messages', () => 'MoreMessages');
jest.mock('@components/post_list/combined_user_activity', () => 'CombinedUserActivity');
jest.mock('@components/post_list/scroll_to_end_view', () => 'ScrollToEndView');
jest.mock('@actions/remote/post', () => {
    return {
        fetchPosts: jest.fn(),
        fetchPostThread: jest.fn(),
        refreshPostsForChannel: jest.fn(),
    };
});
jest.mock('@actions/local/post', () => ({
    removePost: jest.fn(),
}));

import type {PostModel} from '@database/models/server';
import type Database from '@nozbe/watermelondb/Database';

describe('components/post_list/PostList', () => {
    let database: Database;
    const serverUrl = 'https://server.com';
    const refreshPostsSpy = jest.spyOn(postFunctions, 'refreshPostsForChannel');
    const fetchPostThreadSpy = jest.spyOn(postFunctions, 'fetchPostThread');
    const removePostSpy = jest.spyOn(localPostFunctions, 'removePost');
    const unrelatedNativeEventsAttributes = {
        contentSize: {height: 1000, width: 100},
        layoutMeasurement: {height: 100, width: 100},
    };

    beforeAll(async () => {
        const server = await TestHelper.setupServerDatabase();
        database = server.database;
    });

    beforeEach(() => {
        jest.clearAllMocks();
        Platform.select = jest.fn().mockImplementation((obj) => obj.ios);
    });

    const mockPostModel = (overrides: Partial<PostModel> = {}): PostModel => ({
        id: 'post-id',
        channelId: 'channel-id',
        createAt: Date.now(),
        deleteAt: 0,
        type: 'custom_post_type',
        userId: 'user-id',
        ...overrides,
    } as PostModel);

    const mockPosts = [
        mockPostModel(),
    ];

    const baseProps: ComponentProps<typeof PostList> = {
        appsEnabled: false,
        mmBlocksEnabled: false,
        channelId: 'channel-id',
        currentUser: TestHelper.fakeUserModel({
            id: 'current-user',
            username: 'username',
            timezone: {useAutomaticTimezone: true, automaticTimezone: 'UTC', manualTimezone: ''},
        }),
        customEmojiNames: [],
        lastViewedAt: 0,
        location: Screens.CHANNEL,
        posts: mockPosts,
        savedPostIds: new Set(),
        testID: 'post_list',
        shouldShowJoinLeaveMessages: false,
        isChannelAutotranslated: false,
    };

    it('renders correctly with basic props', () => {
        const {getByTestId} = renderWithEverything(
            <PostList
                {...baseProps}
            />,
            {database, serverUrl},
        );
        expect(getByTestId('post_list.flat_list')).toBeTruthy();
    });

    it('should resize a thread for keyboard changes and growing replies without forcing a scroll', async () => {
        let keyboard: ReturnType<typeof useKeyboardState>['stateContext'];
        function ThreadList() {
            keyboard = useKeyboardState().stateContext;
            return (
                <PostList
                    {...baseProps}
                    location={Screens.THREAD}
                    rootId='root-post-id'
                />
            );
        }

        const {getByTestId} = renderWithEverything(
            <KeyboardStateProvider
                enabled={true}
                resizeList={true}
                tabBarHeight={0}
            >
                <ThreadList/>
            </KeyboardStateProvider>,
            {database, serverUrl},
        );

        const list = getByTestId('post_list.flat_list');
        expect(list.props.inverted).toBe(true);
        const resize = async (keyboardHeight: number, draftHeight: number, scrollPosition = 0) => {
            await act(async () => {
                keyboard.scrollPosition.value = scrollPosition;
                keyboard.scrollOffset.value = keyboardHeight;
                keyboard.postInputTranslateY.value = keyboardHeight;
                keyboard.postInputContainerHeight.value = draftHeight;
            });
            await waitFor(() => {
                expect(getByTestId('post_list.viewport')).toHaveAnimatedStyle({marginBottom: keyboardHeight + draftHeight});
            });
            expect(getByTestId('post_list.flat_list')).toBe(list);
            expect(list.props.contentContainerStyle.marginTop).toBe(0);
            expect(list.props.contentInset?.top ?? 0).toBe(0);
            expect(scrollTo).not.toHaveBeenCalled();
        };

        await resize(0, 54);
        await resize(310, 90);
        await resize(310, 132);
        await resize(0, 54, 400);
        await resize(310, 90, 400);
    });

    it('renders posts correctly', () => {
        const props = {
            ...baseProps,
            posts: mockPosts,
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        expect(getByTestId('post_list.post')).toBeTruthy();
    });

    it('shows new message line when specified', () => {
        const props = {
            ...baseProps,
            showNewMessageLine: true,
            lastViewedAt: 1234567000, // Before mockPost's create_at
            posts: [mockPostModel({createAt: 1234567890})],
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        expect(getByTestId('post_list.new_messages_line')).toBeTruthy();
    });

    it('handles refresh in channel', async () => {
        const {getByTestId} = renderWithEverything(<PostList {...baseProps}/>, {database, serverUrl});
        const flatList = getByTestId('post_list.flat_list');

        await act(async () => {
            flatList.props.onRefresh();
        });

        // isBlank is false: the list has posts, so refresh must not reset the cache
        expect(refreshPostsSpy).toHaveBeenCalledWith('https://server.com', 'channel-id', false);
    });

    it('should pass isBlank when the list renders nothing', async () => {
        const props = {...baseProps, posts: []};
        const {getByTestId} = renderWithEverything(<PostList {...props}/>, {database, serverUrl});
        const flatList = getByTestId('post_list.flat_list');

        await act(async () => {
            await flatList.props.onRefresh();
        });

        expect(refreshPostsSpy).toHaveBeenCalledWith('https://server.com', 'channel-id', true);
    });

    it('handles refresh in thread', async () => {
        const props = {
            ...baseProps,
            location: Screens.THREAD,
            rootId: 'root-post-id',
        };

        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );

        const flatList = getByTestId('post_list.flat_list');

        await act(async () => {
            flatList.props.onRefresh();
        });

        expect(fetchPostThreadSpy).toHaveBeenCalledWith(serverUrl, 'root-post-id', expect.any(Object));
    });

    it('removes ephemeral posts on refresh', async () => {
        const ephemeralPost = mockPostModel({id: 'ephemeral1', type: 'system_ephemeral'});
        const props = {
            ...baseProps,
            posts: [mockPostModel(), ephemeralPost],
        };

        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        const flatList = getByTestId('post_list.flat_list');

        await act(async () => {
            flatList.props.onRefresh();
        });

        expect(removePostSpy).toHaveBeenCalledWith(serverUrl, ephemeralPost);
    });

    it('handles scroll to bottom event', () => {
        const {getByTestId} = renderWithEverything(
            <PostList {...baseProps}/>,
            {database},
        );

        act(() => {
            DeviceEventEmitter.emit(Events.POST_LIST_SCROLL_TO_BOTTOM, Screens.CHANNEL);
        });

        const flatList = getByTestId('post_list.flat_list');
        expect(flatList.props.inverted).toBe(true);
    });

    it('highlights specified post', () => {
        const props = {
            ...baseProps,
            highlightedId: mockPosts[0].id,
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );

        const post = getByTestId('post_list.post');
        expect(post.props.highlight).toBe(true);
    });

    it('remeasures thread rows only when text size changes and keeps the list mounted', () => {
        const window = Dimensions.get('window');
        const screen = Dimensions.get('screen');
        const {getByTestId} = renderWithEverything(
            <PostList
                {...baseProps}
                location={Screens.THREAD}
                rootId='root-post-id'
            />,
            {database, serverUrl},
        );
        const list = getByTestId('post_list.flat_list');
        const post = getByTestId('post_list.post');
        const overview = getByTestId('post_list.thread_overview');
        const resized = {...window, width: window.width + 100};
        try {
            act(() => Dimensions.set({window: resized, screen}));
            expect(getByTestId('post_list.post')).toBe(post);
            expect(getByTestId('post_list.thread_overview')).toBe(overview);

            act(() => Dimensions.set({window: {...resized, fontScale: window.fontScale + 1}, screen}));
            expect(getByTestId('post_list.post')).not.toBe(post);
            expect(getByTestId('post_list.thread_overview')).not.toBe(overview);
            expect(getByTestId('post_list.flat_list')).toBe(list);
        } finally {
            act(() => Dimensions.set({window, screen}));
        }
    });

    it('renders thread overview in thread screen', () => {
        const props = {
            ...baseProps,
            location: Screens.THREAD,
            rootId: 'root-post-id',
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        expect(getByTestId('post_list.thread_overview')).toBeTruthy();
    });

    it('shows more messages button when specified', () => {
        const props = {
            ...baseProps,
            showMoreMessages: true,
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database},
        );
        expect(getByTestId('post_list.more_messages_button')).toBeTruthy();
    });

    it('handles onEndReached callback', () => {
        const onEndReached = jest.fn();
        const props = {
            ...baseProps,
            onEndReached,
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        const flatList = getByTestId('post_list.flat_list');

        act(() => {
            flatList.props.onEndReached();
        });

        expect(onEndReached).toHaveBeenCalled();
    });

    it('handles onViewableItemsChanged callback', async () => {
        jest.useFakeTimers({doNotFake: ['nextTick']});
        const emitSpy = jest.spyOn(DeviceEventEmitter, 'emit');
        const {getByTestId} = renderWithEverything(
            <PostList {...baseProps}/>,
            {database, serverUrl},
        );
        const flatList = getByTestId('post_list.flat_list');

        const mockViewableItems = [{
            item: {type: 'post', value: {currentPost: mockPosts[0]}},
            isViewable: true,
        }];

        act(() => {
            flatList.props.onViewableItemsChanged({viewableItems: mockViewableItems});
        });

        // Verify the DeviceEventEmitter.emit was called with correct params
        await waitFor(() => {
            expect(emitSpy).toHaveBeenCalledWith(
                Events.ITEM_IN_VIEWPORT,
                {[`${Screens.CHANNEL}-${mockPosts[0].id}`]: true},
            );
        });

        // Flush the 250ms debounce timer (trackInitialRenderMetrics → setShowAllPosts)
        // so it doesn't fire outside act() after the test ends.
        act(() => {
            jest.runAllTimers();
        });
        jest.useRealTimers();
    });

    it('handles scroll to index failure', async () => {
        const posts = Array.from({length: 10}, (_, i) =>
            mockPostModel({id: `post-${i}`, createAt: Date.now() + i}),
        );
        const props = {
            ...baseProps,
            posts,
            highlightedId: 'post-5',
        };

        const mockScrollToIndex = jest.fn();
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        const flatList = getByTestId('post_list.flat_list');
        flatList.props.scrollToIndex = mockScrollToIndex;

        act(() => {
            flatList.props.onScrollToIndexFailed({
                index: 5,
                highestMeasuredFrameIndex: 3,
                averageItemLength: 100,
            });
        });

        // When highlightedId is present, scrollToIndex should not be called
        expect(mockScrollToIndex).not.toHaveBeenCalled();
    });

    it('renders different post types correctly', async () => {
        const posts = [
            mockPostModel({type: 'system_join_channel'}),
            mockPostModel({type: 'system_leave_channel'}),
        ];
        const props = {
            ...baseProps,
            posts,
            shouldShowJoinLeaveMessages: true,
        };

        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );

        expect(getByTestId('post_list.combined_user_activity')).toBeTruthy();
    });

    it('handles scroll events and not show scroll-to-end button', () => {
        const posts = Array.from({length: 5}, (_, i) =>
            mockPostModel({id: `post-${i}`, createAt: Date.now() + i}),
        );

        const {getByTestId} = renderWithEverything(
            <PostList
                {...baseProps}
                posts={posts}
            />,
            {database, serverUrl},
        );

        const flatList = getByTestId('post_list.flat_list');

        act(() => {
            flatList.props.onScroll({
                nativeEvent: {
                    contentOffset: {y: 0},
                    ...unrelatedNativeEventsAttributes,
                },
            });
        });

        const scrollToEndView = getByTestId('scroll-to-end-view');
        expect(scrollToEndView.props).toHaveProperty('showScrollToEndBtn', false);
        expect(scrollToEndView.props).toHaveProperty('isNewMessage', false);
    });

    it('handles scroll events and updates scroll to end button visibility with new message', () => {
        const posts = Array.from({length: 5}, (_, i) =>
            mockPostModel({id: `post-${i}`, createAt: Date.now() + i}),
        );

        const {getByTestId, rerender} = renderWithEverything(
            <PostList
                {...baseProps}
                posts={posts}
            />,
            {database, serverUrl},
        );

        // a new post added
        const newPosts = [mockPostModel({createAt: Date.now() + 200}), ...posts];

        rerender(
            <PostList
                {...baseProps}
                posts={newPosts}
            />);

        const flatList = getByTestId('post_list.flat_list');

        // which causes the content offset to shift
        act(() => {
            flatList.props.onMomentumScrollEnd({
                nativeEvent: {
                    contentOffset: {y: 200},
                    ...unrelatedNativeEventsAttributes,
                },
            });
        });
        const scrollToEndView = getByTestId('scroll-to-end-view');
        expect(scrollToEndView.props).toHaveProperty('showScrollToEndBtn', true);
        expect(scrollToEndView.props).toHaveProperty('isNewMessage', true);

        // if user post an image, scroll to bottom being called to push offset to 0, which causes the "New Messages" message to disappear
        act(() => {
            flatList.props.onMomentumScrollEnd({
                nativeEvent: {
                    contentOffset: {y: 0},
                    ...unrelatedNativeEventsAttributes,
                },
            });
        });
        expect(scrollToEndView.props).toHaveProperty('showScrollToEndBtn', false);
        expect(scrollToEndView.props).toHaveProperty('isNewMessage', false);
    });

    it('disables pull to refresh when specified', async () => {
        const props = {
            ...baseProps,
            disablePullToRefresh: true,
        };
        const {getByTestId} = renderWithEverything(
            <PostList {...props}/>,
            {database, serverUrl},
        );
        const flatList = getByTestId('post_list.flat_list');

        await act(async () => {
            flatList.props.onRefresh();
        });

        expect(refreshPostsSpy).not.toHaveBeenCalled();
    });
});
