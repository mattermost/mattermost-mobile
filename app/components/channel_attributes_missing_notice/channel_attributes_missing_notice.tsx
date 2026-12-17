// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {type LayoutChangeEvent, View} from 'react-native';

import Button from '@components/button';
import CompassIcon from '@components/compass_icon';
import FormattedText from '@components/formatted_text';
import {useTheme} from '@context/theme';
import {usePreventDoubleTap} from '@hooks/utils';
import {openChannelInfoForAttribute} from '@screens/navigation';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import type {ChannelAttributeField} from '@utils/channel_attributes';

const messages = defineMessages({
    text: {
        id: 'channel_attributes.missing_notice.text',
        defaultMessage: 'Channel attribute values are missing',
    },
    addValues: {
        id: 'channel_attributes.missing_notice.add_values',
        defaultMessage: 'Add values',
    },
    channelInfoTitle: {
        id: 'screens.channel_info',
        defaultMessage: 'Channel info',
    },
});

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        position: 'absolute',
        left: 8,
        right: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: changeOpacity(theme.awayIndicator, 0.32),
        backgroundColor: theme.centerChannelBg,
        overflow: 'hidden',
    },
    content: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
        paddingLeft: 12,
        paddingRight: 8,
        backgroundColor: changeOpacity(theme.awayIndicator, 0.08),
    },
    text: {
        flex: 1,
        color: theme.centerChannelColor,
        ...typography('Body', 100, 'SemiBold'),
    },
}));

type Props = {
    channelId: string;
    groupCallsAllowed: boolean;

    // The fixable missing fields, in display order; never empty.
    fields: ChannelAttributeField[];

    // Distance from the top of the channel screen, below the header and its bars.
    top: number;

    // Reports the notice's height, and 0 once it goes, so the new messages pill can sit below it.
    onHeightChange: (height: number) => void;
};

/**
 * Tells a channel admin the channel lacks required attribute values they can set,
 * like the webapp's notice. Not dismissible: it goes once the values are set.
 */
const ChannelAttributesMissingNotice = ({channelId, groupCallsAllowed, fields, top, onHeightChange}: Props) => {
    const theme = useTheme();
    const styles = getStyleSheet(theme);
    const intl = useIntl();

    const firstFieldId = fields[0].id;
    const onAddValues = usePreventDoubleTap(useCallback(() => {
        openChannelInfoForAttribute(channelId, intl.formatMessage(messages.channelInfoTitle), groupCallsAllowed, firstFieldId);
    }, [channelId, firstFieldId, groupCallsAllowed, intl]));

    const containerStyle = useMemo(() => [styles.container, {top}], [styles.container, top]);

    const onLayout = useCallback((e: LayoutChangeEvent) => {
        onHeightChange(e.nativeEvent.layout.height);
    }, [onHeightChange]);

    useEffect(() => {
        return () => onHeightChange(0);
    }, [onHeightChange]);

    return (
        <View
            style={containerStyle}
            testID='channel.missing_attributes_notice'
            onLayout={onLayout}
        >
            <View style={styles.content}>
                <CompassIcon
                    name='alert-outline'
                    size={18}
                    color={theme.awayIndicator}
                />
                <FormattedText
                    {...messages.text}
                    style={styles.text}
                />
                <Button
                    text={intl.formatMessage(messages.addValues)}
                    onPress={onAddValues}
                    theme={theme}
                    size='s'
                    emphasis='tertiary'
                    testID='channel.missing_attributes_notice.add_values.button'
                />
            </View>
        </View>
    );
};

export default ChannelAttributesMissingNotice;
