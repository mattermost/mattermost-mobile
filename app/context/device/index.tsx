// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import RNUtils, {type SplitViewResult} from '@mattermost/rnutils';
import React, {createContext, useEffect, useState} from 'react';
import {NativeEventEmitter, Platform} from 'react-native';

type Props = {
    children: React.ReactNode;
}

const emitter = new NativeEventEmitter(RNUtils);

let info = RNUtils.isRunningInSplitView();

export const DeviceContext = createContext(info);
const {Provider} = DeviceContext;

const DeviceInfoProvider = ({children}: Props) => {
    const [deviceInfo, setDeviceInfo] = useState(info);
    useEffect(() => {
        const updateLayout = (result: SplitViewResult) => {
            setDeviceInfo(result);
            info = result;
        };
        const listener = emitter.addListener('SplitViewChanged', updateLayout);

        // a background launch can attach the window between module initialization and subscription.
        if (Platform.OS === 'ios') {
            updateLayout(RNUtils.isRunningInSplitView());
        }

        return () => listener.remove();
    }, []);

    return (
        <Provider value={deviceInfo}>
            {children}
        </Provider>);
};

export default DeviceInfoProvider;
