// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect} from 'react';
import {View} from 'react-native';
import {type Edge, SafeAreaView} from 'react-native-safe-area-context';

import {fetchDmGmDecisionsIfNeeded} from '@actions/remote/dm_gm_access';
import CompassIcon from '@components/compass_icon';
import FormattedText from '@components/formatted_text';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import DmGmAccessStore, {type DmGmScope} from '@store/dm_gm_access_store';
import {getWriteDeniedMessage} from '@utils/channel_policy';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';

interface ReadOnlyProps {
    testID?: string;
    writeDenied?: boolean;
    isDmGm?: boolean;
    dmGmWriteScope?: DmGmScope;
}

const getStyle = makeStyleSheetFromTheme((theme: Theme) => ({
    wrapper: {
        backgroundColor: theme.centerChannelBg,
    },
    background: {
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.04),
    },
    container: {
        alignItems: 'center',
        borderTopColor: changeOpacity(theme.centerChannelColor, 0.20),
        borderTopWidth: 1,
        flexDirection: 'row',
        height: 50,
        paddingHorizontal: 12,
    },
    icon: {
        fontSize: 20,
        lineHeight: 22,
        opacity: 0.56,
    },
    text: {
        color: theme.centerChannelColor,
        fontSize: 15,
        lineHeight: 20,
        marginLeft: 9,
        opacity: 0.56,
    },
}));

const edges: Edge[] = ['bottom'];

const ReadOnlyChannnel = ({testID, writeDenied, isDmGm = false, dmGmWriteScope}: ReadOnlyProps) => {
    const theme = useTheme();
    const serverUrl = useServerUrl();
    const style = getStyle(theme);

    // Whether a direct or group message denial covers every conversation is a session answer, asked for
    // while the notice shows whenever none is current, a policy change expiring it among them.
    useEffect(() => {
        if (!writeDenied || !isDmGm) {
            return undefined;
        }
        const subscription = DmGmAccessStore.observeEntry(serverUrl).subscribe((entry) => {
            if (!entry || entry.expired) {
                fetchDmGmDecisionsIfNeeded(serverUrl);
            }
        });
        return () => subscription.unsubscribe();
    }, [writeDenied, isDmGm, serverUrl]);
    return (
        <View style={style.wrapper}>
            <SafeAreaView
                edges={edges}
                style={style.background}
            >
                <View
                    testID={testID}
                    style={style.container}
                >
                    <CompassIcon
                        name='glasses'
                        style={style.icon}
                        color={theme.centerChannelColor}
                    />
                    {writeDenied ? (
                        <FormattedText
                            {...getWriteDeniedMessage(isDmGm, dmGmWriteScope)}
                            style={style.text}
                        />
                    ) : (
                        <FormattedText
                            id='mobile.create_post.read_only'
                            defaultMessage='This channel is read-only.'
                            style={style.text}
                        />
                    )}
                </View>
            </SafeAreaView>
        </View>
    );
};

export default ReadOnlyChannnel;
