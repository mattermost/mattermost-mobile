// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {DeviceEventEmitter} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {Events} from '@constants';
import {DeviceContext} from '@context/device';
import {act, fireEvent, renderWithIntlAndTheme} from '@test/intl-test-helper';

import ChannelRoute from './channel';

jest.mock('@screens/channel', () => {
    const {TextInput} = jest.requireActual('react-native');
    const {ChannelSidebarButton} = jest.requireActual('@screens/channel/header/sidebar');
    return function Conversation() {
        return (
            <>
                <ChannelSidebarButton/>
                <TextInput testID='draft'/>
            </>
        );
    };
});
jest.mock('@screens/home/channel_list/categories_list/header', () => () => null);
jest.mock('@screens/home/channel_list/categories_list/subheader', () => () => null);
jest.mock('@screens/home/channel_list/categories_list/categories', () => () => null);

const layout = (width: number, regularWindow: boolean, left = 0, right = 0, isTablet = false) => (
    <DeviceContext.Provider value={{regularWindow, isTablet, isSplit: false, verticalBar: Boolean(left || right)}}>
        <SafeAreaProvider
            initialMetrics={{
                frame: {width, height: 700, x: 0, y: 0},
                insets: {top: 0, bottom: 0, left, right},
            }}
        >
            <ChannelRoute/>
        </SafeAreaProvider>
    </DeviceContext.Provider>
);

describe('channel route', () => {
    it('preserves the mounted conversation through a live resize and fold', () => {
        const {queryByTestId, getByTestId, rerender} = renderWithIntlAndTheme(layout(466, false, 0, 84));
        const draft = getByTestId('draft');
        expect(queryByTestId('channel.sidebar')).toBeNull();
        rerender(layout(951, true, 0, 84));
        expect(getByTestId('channel.sidebar')).toBeOnTheScreen();
        expect(getByTestId('draft')).toBe(draft);
        rerender(layout(669, true));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        expect(getByTestId('draft')).toBe(draft);
        rerender(layout(466, false, 0, 84));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        expect(getByTestId('draft')).toBe(draft);
    });

    it('should let the user collapse and restore the list without resetting the conversation', () => {
        const {getByTestId, getByRole, queryByTestId} = renderWithIntlAndTheme(layout(951, true, 0, 84));
        const draft = getByTestId('draft');

        fireEvent.press(getByRole('button', {name: 'Channels', expanded: true}));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        fireEvent.press(getByRole('button', {name: 'Channels', expanded: false}));
        expect(getByTestId('channel.sidebar')).toBeOnTheScreen();
        expect(getByTestId('draft')).toBe(draft);
    });

    it('should dismiss the portrait drawer on outside press, selection or a resize', () => {
        const {getByTestId, getByRole, queryByTestId, rerender} = renderWithIntlAndTheme(layout(669, true));
        const draft = getByTestId('draft');
        const open = () => fireEvent.press(getByRole('button', {name: 'Channels'}));

        open();
        expect(getByTestId('channel.sidebar')).toBeOnTheScreen();
        fireEvent.press(getByRole('button', {name: 'Close'}));
        expect(queryByTestId('channel.sidebar')).toBeNull();

        open();
        act(() => {
            DeviceEventEmitter.emit(Events.CHANNEL_SWITCH, true);
        });
        expect(queryByTestId('channel.sidebar')).toBeNull();

        open();
        rerender(layout(951, true, 0, 84));
        expect(queryByTestId('channel.sidebar.close')).toBeNull();
        expect(getByTestId('channel.sidebar')).toBeOnTheScreen();

        rerender(layout(669, true));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        expect(getByTestId('draft')).toBe(draft);
    });

    it('keeps the drawer open if a previous switch finishes and ignores switches in two columns', () => {
        const {getByTestId, getByRole, rerender} = renderWithIntlAndTheme(layout(669, true));
        fireEvent.press(getByRole('button', {name: 'Channels'}));
        act(() => {
            DeviceEventEmitter.emit(Events.CHANNEL_SWITCH, false);
        });
        expect(getByTestId('channel.sidebar.close')).toBeOnTheScreen();

        rerender(layout(951, true));
        act(() => {
            DeviceEventEmitter.emit(Events.CHANNEL_SWITCH, true);
        });
        expect(getByTestId('channel.sidebar')).toBeOnTheScreen();
    });

    it('reserves space for either side and leaves compact windows and tablets alone', () => {
        const {queryByTestId, rerender} = renderWithIntlAndTheme(layout(820, true, 84));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        rerender(layout(820, true, 0, 84));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        rerender(layout(940, false));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        expect(queryByTestId('channel_header.sidebar.button')).toBeNull();
        rerender(layout(940, true, 0, 0, true));
        expect(queryByTestId('channel.sidebar')).toBeNull();
        expect(queryByTestId('channel_header.sidebar.button')).toBeNull();
    });
});
