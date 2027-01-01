// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {createContext, useContext} from 'react';
import {useIntl} from 'react-intl';
import {Pressable, StyleSheet} from 'react-native';

import CompassIcon from '@components/compass_icon';
import {useTheme} from '@context/theme';
import usePressableOpacityStyle from '@hooks/use_pressable_opacity';

type Sidebar = {
    expanded: boolean;
    toggle: () => void;
};

export const ChannelSidebarContext = createContext<Sidebar | undefined>(undefined);

const styles = StyleSheet.create({
    toggle: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 44,
        height: 44,
    },
});

export function ChannelSidebarButton() {
    const sidebar = useContext(ChannelSidebarContext);
    const theme = useTheme();
    const intl = useIntl();
    const buttonStyle = usePressableOpacityStyle(styles.toggle);

    if (!sidebar) {
        return null;
    }

    return (
        <Pressable
            accessibilityLabel={intl.formatMessage({id: 'channel_list.channels_category', defaultMessage: 'Channels'})}
            accessibilityRole='button'
            accessibilityState={{expanded: sidebar.expanded}}
            onPress={sidebar.toggle}
            style={buttonStyle}
            testID='channel_header.sidebar.button'
        >
            <CompassIcon
                color={theme.sidebarHeaderTextColor}
                name='dock-left'
                size={24}
            />
        </Pressable>
    );
}
