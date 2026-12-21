// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Text, View} from 'react-native';

import FormattedText from '@components/formatted_text';
import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import type {PostAttributeRowData} from '@utils/post_attributes';

const messages = defineMessages({
    emptyValue: {
        id: 'mobile.post_attributes.empty_value',
        defaultMessage: '—',
    },
    noValue: {
        id: 'mobile.post_attributes.no_value',
        defaultMessage: 'No value',
    },
});

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    label: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
        marginBottom: 4,
        ...typography('Body', 75, 'SemiBold'),
    },
    chips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },

    // A chip wraps its text instead of cutting it: the sheet is where the whole value is read.
    chip: {
        borderRadius: 4,
        paddingHorizontal: 8,
        paddingVertical: 4,
        maxWidth: '100%',
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.08),
    },
    chipText: {
        color: theme.centerChannelColor,
        ...typography('Body', 100, 'SemiBold'),
    },
    chipTextUppercase: {
        textTransform: 'uppercase',
        letterSpacing: 0.2,
    },
    text: {
        color: theme.centerChannelColor,
        ...typography('Body', 200),
    },
    empty: {
        color: changeOpacity(theme.centerChannelColor, 0.56),
        ...typography('Body', 200),
    },
}));

type Props = {
    row: PostAttributeRowData;
};

const AttributeRow = ({row}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const styles = getStyleSheet(theme);
    const testID = `post_attributes_sheet.row.${row.fieldId}`;

    let value;
    if (!row.values.length) {
        value = (
            <FormattedText
                {...messages.emptyValue}
                style={styles.empty}
                accessibilityLabel={intl.formatMessage(messages.noValue)}
                testID={`${testID}.empty`}
            />
        );
    } else if (row.asChips) {
        value = (
            <View style={styles.chips}>
                {row.values.map((text, index) => (
                    <View

                        // The list is never reordered, and two values can read the same.
                        // eslint-disable-next-line react/no-array-index-key
                        key={`${index}-${text}`}
                        style={[styles.chip, row.colors && {backgroundColor: row.colors.backgroundColor}]}
                        testID={`${testID}.chip.${index}`}
                    >
                        <Text
                            style={[styles.chipText, row.colors && [styles.chipTextUppercase, {color: row.colors.color}]]}
                            testID={`${testID}.chip.${index}.value`}
                        >
                            {text}
                        </Text>
                    </View>
                ))}
            </View>
        );
    } else {
        value = (
            <Text
                style={styles.text}
                testID={`${testID}.value`}
            >
                {row.values.join(', ')}
            </Text>
        );
    }

    return (
        <View testID={testID}>
            <Text
                style={styles.label}
                testID={`${testID}.label`}
            >
                {row.label}
            </Text>
            {value}
        </View>
    );
};

export default AttributeRow;
