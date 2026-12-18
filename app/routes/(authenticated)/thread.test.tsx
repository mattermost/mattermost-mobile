// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, within} from '@testing-library/react-native';
import React from 'react';
import {Dimensions} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {DeviceContext} from '@context/device';
import Thread from '@screens/thread/thread';
import ThreadFollowButton from '@screens/thread/thread_follow_button/thread_follow_button';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import ThreadRoute from './thread';

import type PostModel from '@typings/database/models/servers/post';

const mockSetOptions = jest.fn();
jest.mock('expo-router', () => ({
    useLocalSearchParams: () => ({rootId: '"thread-1"', channelName: '"Design"'}),
    useNavigation: () => ({setOptions: mockSetOptions}),
}));
jest.mock('@screens/thread', () => () => null);
jest.mock('@screens/thread/thread_content', () => () => null);
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));

describe('ThreadRoute', () => {
    it('should keep only Follow in the header when the vertical bar is active', () => {
        const screen = (verticalBar: boolean) => (
            <DeviceContext.Provider value={{isTablet: false, isSplit: false, verticalBar}}>
                <Thread
                    rootId='thread-1'
                    rootPost={{id: 'thread-1'} as PostModel}
                    isCRTEnabled={true}
                    includeChannelBanner={false}
                    showJoinCallBanner={false}
                    isInACall={false}
                    showIncomingCalls={false}
                    scheduledPostCount={0}
                />
            </DeviceContext.Provider>
        );
        const {rerender} = renderWithIntlAndTheme(screen(true));
        const items = mockSetOptions.mock.lastCall![0].unstable_headerRightItems();
        expect(items).toHaveLength(1);
        expect(items[0].element.props.threadId).toBe('thread-1');

        rerender(screen(false));
        expect(mockSetOptions.mock.lastCall![0].unstable_headerRightItems).toBeUndefined();
        expect(mockSetOptions.mock.lastCall![0].headerRight().props.threadId).toBe('thread-1');
    });

    it('restores the custom header when the native vertical bar goes away', () => {
        const screen = (verticalBar: boolean) => (
            <DeviceContext.Provider value={{isTablet: false, isSplit: false, verticalBar}}>
                <ThreadRoute/>
            </DeviceContext.Provider>
        );
        const {rerender} = renderWithIntlAndTheme(screen(true));
        expect(mockSetOptions.mock.lastCall![0]).toMatchObject({
            header: undefined,
            headerBackVisible: true,
            headerShown: true,
            headerTitle: 'Thread in Design',
        });

        rerender(screen(false));
        expect(mockSetOptions.mock.lastCall![0].header).toEqual(expect.any(Function));
    });

    it('remeasures the Follow label in place when text size changes', () => {
        const window = Dimensions.get('window');
        const screen = Dimensions.get('screen');
        const {getByText, getByTestId} = renderWithIntlAndTheme(
            <ThreadFollowButton
                threadId='thread-1'
                teamId='team-1'
                isFollowing={false}
            />,
        );
        const button = getByTestId('thread.follow_thread.button');
        const label = getByText('Follow');
        try {
            act(() => Dimensions.set({window: {...window, fontScale: window.fontScale + 1}, screen}));
            expect(getByText('Follow')).not.toBe(label);
            expect(getByTestId('thread.follow_thread.button')).toBe(button);
        } finally {
            act(() => Dimensions.set({window, screen}));
        }
    });

    it('keeps Back and Follow inside the horizontal safe area of the stack header', () => {
        renderWithIntlAndTheme(<ThreadRoute/>);
        const {header} = mockSetOptions.mock.lastCall![0];
        const headerRight = () => (
            <ThreadFollowButton
                threadId='thread-1'
                teamId='team-1'
                isFollowing={false}
            />
        );
        const {UNSAFE_getByType: getByType} = renderWithIntlAndTheme(header({options: {headerRight}}));
        const safeArea = getByType(SafeAreaView);
        expect(safeArea.props.edges).toEqual(expect.arrayContaining(['left', 'right']));
        expect(within(safeArea).getByTestId('navigation.header.back')).toBeOnTheScreen();
        expect(within(safeArea).getByTestId('thread.follow_thread.button')).toBeOnTheScreen();
    });
});
