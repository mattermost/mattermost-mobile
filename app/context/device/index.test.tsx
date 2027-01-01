// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import RNUtils from '@mattermost/rnutils';
import React, {useContext} from 'react';
import {NativeEventEmitter, Text, View} from 'react-native';

import DeviceInfoProvider, {DeviceContext} from '@context/device';
import {act, render} from '@test/intl-test-helper';

const emitter = new NativeEventEmitter(RNUtils);

const TestComponent = () => {
    const {isSplit, isTablet, regularWindow, verticalBar} = useContext(DeviceContext);

    return (
        <View>
            <Text testID='isSplit'>{isSplit}</Text>
            <Text testID='regularWindow'>{regularWindow}</Text>
            <Text testID='verticalBar'>{verticalBar}</Text>
            <Text testID='isTablet'>{isTablet}</Text>
        </View>
    );
};

describe('<DeviceInfoProvider/>', () => {
    it('should match the initial value of the context', () => {
        const {getByTestId} = render(
            <DeviceInfoProvider>
                <TestComponent/>
            </DeviceInfoProvider>,
        );

        const isTablet = getByTestId('isTablet');
        const isSplitView = getByTestId('isSplit');
        expect(isTablet.props.children).toBe(false);
        expect(isSplitView.props.children).toBe(false);
    });

    it('picks up a window attached before the provider subscribed and tracks later changes', () => {
        const layout = {isTablet: false, isSplit: false, regularWindow: true, verticalBar: true};
        jest.mocked(RNUtils.isRunningInSplitView).mockReturnValueOnce(layout);
        const {getByTestId} = render(
            <DeviceInfoProvider>
                <TestComponent/>
            </DeviceInfoProvider>,
        );

        expect(getByTestId('regularWindow').props.children).toBe(true);
        expect(getByTestId('verticalBar').props.children).toBe(true);

        act(() => {
            emitter.emit('SplitViewChanged', {...layout, regularWindow: false, verticalBar: false});
        });
        expect(getByTestId('regularWindow').props.children).toBe(false);
        expect(getByTestId('verticalBar').props.children).toBe(false);
    });

    it('should match the value emitted of the context', () => {
        const {getByTestId} = render(
            <DeviceInfoProvider>
                <TestComponent/>
            </DeviceInfoProvider>,
        );

        act(() => {
            emitter.emit('SplitViewChanged', {isTablet: true, isSplit: true});
        });

        const isTablet = getByTestId('isTablet');
        const isSplitView = getByTestId('isSplit');
        expect(isTablet.props.children).toBe(true);
        expect(isSplitView.props.children).toBe(true);
    });
});
