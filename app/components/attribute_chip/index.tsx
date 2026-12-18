// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo} from 'react';
import {Text, View} from 'react-native';

import {NEUTRAL_CHIP_HEADER_BG, NEUTRAL_CHIP_HEADER_TEXT} from '@constants/channel_attributes';
import {useTheme} from '@context/theme';
import {getContrastingSimpleColor} from '@utils/general';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

// Hard character cap per chip. Values longer than this are truncated with an
// ellipsis so one long label cannot consume the whole header row. Not applied to
// 'option': in a picker, two names can share their first fifteen characters.
const MAX_CHARS = 15;

// Wraps several AttributeChips for one multi-valued attribute so they wrap
// onto additional lines instead of running off-screen, right-aligned to match
// a single chip's position. Shared by every surface that renders more than
// one chip per attribute (header overflow sheet, Channel Info), so the
// wrapping behavior can't drift between them.
export const attributeChipGroupStyle = {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
    justifyContent: 'flex-end' as const,
    gap: 4,
};

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        paddingHorizontal: 6,
        borderRadius: 4,
        justifyContent: 'center',
    },
    neutralContainer: {
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.08),
    },

    // Neutral chip for the dark channel header: solid light-gray so it reads
    // clearly on any sidebarBg color. Text is dark to contrast the light background.
    neutralContainerHeader: {
        backgroundColor: NEUTRAL_CHIP_HEADER_BG,
    },
    text: {
        ...typography('Body', 25, 'SemiBold'),
        textTransform: 'uppercase',
        letterSpacing: 0.2,
    },

    // Under a post: 18pt tall, and it gives way to the row (flexShrink) instead of cutting itself
    // at a fixed length. A coloured chip is uppercased, as a marking; a neutral one shows the
    // value as stored.
    postContainer: {
        paddingHorizontal: 5,
        paddingVertical: 1,
        flexShrink: 1,
    },
    postText: {
        ...typography('Body', 25, 'SemiBold'),
        letterSpacing: 0.2,
    },
    postTextUppercase: {
        textTransform: 'uppercase',
    },
    postNeutralText: {
        color: theme.centerChannelColor,
    },
    neutralText: {
        color: changeOpacity(theme.centerChannelColor, 0.75),
    },
    neutralTextHeader: {
        color: NEUTRAL_CHIP_HEADER_TEXT,
    },
}));

type Props = {

    // The attribute's name, used for the accessibility label so a screen reader
    // hears which attribute the value belongs to.
    label: string;

    value: string;

    // Hex from the option definition. Absent or malformed falls back to the
    // neutral treatment rather than guessing at a readable foreground.
    color?: string;

    // The foreground for `color`, when it isn't derived from it: a palette colour that is
    // not hex, such as a theme colour with some opacity, can't be measured.
    textColor?: string;

    // False where the label is already visible beside the chip, so it is not
    // announced twice.
    announceLabel?: boolean;

    // 'header' for chips inside the dark channel header; 'info' (default) for
    // chips on a light surface such as Channel Info or the overflow sheet; 'option' in a picker;
    // 'post' under a post. Only affects the neutral fallback colors — option colors are unchanged.
    variant?: 'header' | 'info' | 'option' | 'post';

    testID?: string;
};

/**
 * One channel attribute value, as a chip.
 *
 * The value is always rendered as text: color must never be the only carrier of
 * meaning. The background is administrator-chosen, so the foreground is derived
 * from its luminance with getContrastingSimpleColor, the same helper the channel
 * banner uses.
 *
 * A chip is information, not a control. It reports nothing about access, and no
 * string here may suggest otherwise.
 */
const AttributeChip = ({label, value, color, textColor, announceLabel = true, variant = 'info', testID}: Props) => {
    const theme = useTheme();
    const styles = getStyleSheet(theme);

    const isPost = variant === 'post';
    const {containerStyle, textStyle} = useMemo(() => {
        const baseContainer = isPost ? [styles.container, styles.postContainer] : styles.container;
        const baseText = isPost ? styles.postText : styles.text;
        if (color) {
            const foreground = textColor ?? getContrastingSimpleColor(color);
            if (foreground) {
                return {
                    containerStyle: [baseContainer, {backgroundColor: color}],
                    textStyle: [baseText, isPost && styles.postTextUppercase, {color: foreground}],
                };
            }
        }

        // Malformed hex or no color: use the neutral fallback for this variant.
        const neutralBg = variant === 'header' ? styles.neutralContainerHeader : styles.neutralContainer;
        let neutralFg = variant === 'header' ? styles.neutralTextHeader : styles.neutralText;
        if (isPost) {
            neutralFg = styles.postNeutralText;
        }
        return {
            containerStyle: [baseContainer, neutralBg],
            textStyle: [baseText, neutralFg],
        };
    }, [color, textColor, variant, isPost, styles]);

    const displayValue = variant !== 'option' && !isPost && value.length > MAX_CHARS ? `${value.slice(0, MAX_CHARS)}…` : value;

    return (
        <View
            style={containerStyle}
            testID={testID}
        >
            <Text
                style={textStyle}
                numberOfLines={variant === 'option' ? undefined : 1}
                ellipsizeMode={variant === 'option' ? undefined : 'tail'}
                accessibilityLabel={announceLabel ? `${label}: ${value}` : value}
                testID={testID ? `${testID}.value` : undefined}
            >
                {displayValue}
            </Text>
        </View>
    );
};

export default AttributeChip;
