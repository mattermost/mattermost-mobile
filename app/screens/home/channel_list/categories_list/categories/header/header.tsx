// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect} from 'react';
import {useIntl} from 'react-intl';
import {Text, TouchableOpacity, View} from 'react-native';
import Animated, {cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';

import {toggleCollapseCategory} from '@actions/local/category';
import CompassIcon from '@components/compass_icon';
import {CHANNELS_CATEGORY, FAVORITES_CATEGORY, DMS_CATEGORY} from '@constants/categories';
import {CHANNEL_LIST_MAX_FONT_SIZE_MULTIPLIER} from '@constants/view';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import type CategoryModel from '@typings/database/models/servers/category';

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        paddingVertical: 8,
        marginTop: 12,
        paddingLeft: 2,
        marginLeft: 16,
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    heading: {
        color: changeOpacity(theme.sidebarText, 0.64),
        textTransform: 'uppercase',
        ...typography('Heading', 75),
    },
    chevron: {
        marginTop: -2,
        marginRight: 2,
        color: changeOpacity(theme.sidebarText, 0.64),
        width: 20,
        height: 20,
    },
    muted: {
        opacity: 0.32,
    },
}));

type Props = {
    category: CategoryModel;
    hasChannels: boolean;
}

const AnimatedCompassIcon = Animated.createAnimatedComponent(CompassIcon);

const CategoryHeader = ({category, hasChannels}: Props) => {
    const {formatMessage} = useIntl();
    const theme = useTheme();
    const styles = getStyleSheet(theme);
    const serverUrl = useServerUrl();
    const rotate = useSharedValue(category.collapsed ? -90 : 0);

    // Action
    const toggleCollapse = useCallback(() => toggleCollapseCategory(serverUrl, category.id), [category.id, serverUrl]);

    const animatedStyle = useAnimatedStyle(() => {
        return {
            transform: [{rotate: `${rotate.value}deg`}],
        };
    });

    useEffect(() => {
        rotate.value = withTiming(category.collapsed ? -90 : 0, {
            duration: 100,
            easing: Easing.linear,
        });
        return () => cancelAnimation(rotate);

    // We only want to update the shared value when `category.collapsed` changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [category.collapsed]);

    // Hide favs if empty
    if (!hasChannels && category.type === FAVORITES_CATEGORY) {
        return (null);
    }

    let displayName = category.displayName;
    switch (category.type) {
        case FAVORITES_CATEGORY:
            displayName = formatMessage({id: 'channel_list.favorites_category', defaultMessage: 'Favorites'});
            break;
        case CHANNELS_CATEGORY:
            displayName = formatMessage({id: 'channel_list.channels_category', defaultMessage: 'Channels'});
            break;
        case DMS_CATEGORY:
            displayName = formatMessage({id: 'channel_list.dms_category', defaultMessage: 'Direct messages'});
            break;
    }

    return (
        <TouchableOpacity
            onPress={toggleCollapse}
            testID={`channel_list.category_header.${category.type}.collapsed.${category.collapsed}`}
        >
            <View style={[styles.container, category.muted ? styles.muted : null]}>
                <AnimatedCompassIcon
                    name={'chevron-down'}
                    style={[styles.chevron, animatedStyle]}
                    size={20}
                />
                <Text
                    maxFontSizeMultiplier={CHANNEL_LIST_MAX_FONT_SIZE_MULTIPLIER}
                    style={styles.heading}
                    testID={`channel_list.category_header.${category.type}.display_name`}
                >
                    {displayName}
                </Text>
            </View>
        </TouchableOpacity>
    );
};

export default CategoryHeader;
