// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Portal} from '@gorhom/portal';
import React, {useEffect, useMemo} from 'react';
import {StyleSheet, View} from 'react-native';
import {SafeAreaInsetsContext, useSafeAreaInsets} from 'react-native-safe-area-context';

import {fetchAccessControlAttributeFields} from '@actions/remote/classification';
import {CLASSIFICATION_BANNER_TOTAL_HEIGHT} from '@constants/view';
import {useServerUrl} from '@context/server';

import GlobalClassificationBanner from './global_classification_banner';

export const GLOBAL_BANNER_PORTAL_HOST = 'global_banner';

const styles = StyleSheet.create({
    wrapper: {
        position: 'absolute',
        left: 0,
        right: 0,
    },
});

type Props = {
    visible: boolean;
    levelName: string;
    color: string;
    classificationEnabled: boolean;
    hostName: string;
    children: React.ReactNode;
}

export default function GlobalClassificationBannerContainer({visible, levelName, color, classificationEnabled, hostName, children}: Props) {
    const serverUrl = useServerUrl();
    const realInsets = useSafeAreaInsets();

    // The banner state is derived from stored property rows, and those rows are now
    // fetched whenever *either* the classification or the channel attributes flag
    // is on. So visibility has to re-check the classification flag here: without
    // it, enabling channel attributes would surface the global classification
    // banner on a server where classification markings are switched off.
    const showBanner = visible && classificationEnabled;
    const bannerHeight = showBanner ? CLASSIFICATION_BANNER_TOTAL_HEIGHT : 0;

    const adjustedInsets = useMemo(
        () => ({...realInsets, top: realInsets.top + bannerHeight}),
        [realInsets, bannerHeight],
    );

    // Respect the cache on mount and server switch. A flag or licence change that turns
    // one of the fetched object types on or off forces the fetch in the config and
    // licence websocket handlers instead, for every connected server, so a change on a
    // server that isn't on screen isn't hidden behind the one-hour cache.
    useEffect(() => {
        fetchAccessControlAttributeFields(serverUrl);
    }, [serverUrl]);

    return (
        <>
            <SafeAreaInsetsContext.Provider value={adjustedInsets}>
                {children}
            </SafeAreaInsetsContext.Provider>
            {showBanner && (
                <Portal hostName={hostName}>
                    <View
                        style={[styles.wrapper, {top: realInsets.top}]}
                        pointerEvents='none'
                    >
                        <GlobalClassificationBanner
                            visible={showBanner}
                            levelName={levelName}
                            color={color}
                        />
                    </View>
                </Portal>
            )}
        </>
    );
}
