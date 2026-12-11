// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, DeviceEventEmitter, Platform, StyleSheet, View} from 'react-native';

import {Events, General} from '@constants';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import EphemeralStore from '@store/ephemeral_store';
import {isDefaultChannel} from '@utils/channel';

import DirectChannel from './direct_channel';
import PublicOrPrivateChannel from './public_or_private_channel';
import TownSquare from './townsquare';

import type ChannelModel from '@typings/database/models/servers/channel';
import type RoleModel from '@typings/database/models/servers/role';

type Props = {
    channel?: ChannelModel;
    managementDenied: boolean;
    writeDenied: boolean;
    roles: RoleModel[];
}

const PADDING_TOP = Platform.select({ios: 150, default: 100});

const styles = StyleSheet.create({
    container: {
        marginVertical: 12,
        paddingTop: PADDING_TOP,
        overflow: 'hidden',
    },
});

const Intro = ({channel, managementDenied, roles, writeDenied}: Props) => {
    const theme = useTheme();
    const serverUrl = useServerUrl();
    const [fetching, setFetching] = useState(EphemeralStore.isLoadingMessagesForChannel(serverUrl, channel?.id || ''));
    const [showActivityIndicator, setShowActivityIndicator] = useState(false);

    const element = useMemo(() => {
        if (!channel) {
            return null;
        }

        if (channel.type === General.OPEN_CHANNEL && isDefaultChannel(channel)) {
            return (
                <TownSquare
                    channelId={channel.id}
                    displayName={channel.displayName}
                    managementDenied={managementDenied}
                    roles={roles}
                    theme={theme}
                />
            );
        }

        switch (channel.type) {
            case General.OPEN_CHANNEL:
            case General.PRIVATE_CHANNEL:
                return (
                    <PublicOrPrivateChannel
                        channel={channel}
                        managementDenied={managementDenied}
                        roles={roles}
                        theme={theme}
                    />
                );
            default:
                return (
                    <DirectChannel
                        channel={channel}
                        theme={theme}
                        writeDenied={writeDenied}
                    />
                );
        }
    }, [channel, managementDenied, roles, theme, writeDenied]);

    useEffect(() => {
        const listener = DeviceEventEmitter.addListener(Events.LOADING_CHANNEL_POSTS, ({serverUrl: eventServerUrl, channelId: eventChannelId, value}) => {
            if (eventServerUrl === serverUrl && eventChannelId === channel?.id) {
                setFetching(value);
            }
        });

        // A load that ended between the render and this subscription was not heard, so re-read it.
        setFetching(EphemeralStore.isLoadingMessagesForChannel(serverUrl, channel?.id || ''));

        return () => listener.remove();
    }, [serverUrl, channel?.id]);

    useEffect(() => {
        let timeout: NodeJS.Timeout;
        if (fetching) {
            timeout = setTimeout(() => {
                setShowActivityIndicator(true);
            }, 500);
        } else {
            setShowActivityIndicator(false);
        }

        return () => {
            if (timeout) {
                clearTimeout(timeout);
            }
        };
    }, [fetching]);

    if (showActivityIndicator) {
        return (
            <ActivityIndicator
                size='small'
                color={theme.centerChannelColor}
                style={styles.container}
            />
        );
    }

    return (
        <View style={styles.container}>
            {element}
        </View>
    );
};

export default Intro;
