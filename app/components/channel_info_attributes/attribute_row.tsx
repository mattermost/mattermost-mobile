// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Pressable, Text, View} from 'react-native';

import AttributeChip, {attributeChipGroupStyle} from '@components/attribute_chip';
import CompassIcon from '@components/compass_icon';
import FormattedText from '@components/formatted_text';
import {useTheme} from '@context/theme';
import {getPropertyFieldLabel, type AttributeEditability, type ResolvedChannelAttribute} from '@utils/channel_attributes';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

export const ROW_MIN_HEIGHT = 40;

const lockReasons = defineMessages({
    never: {
        id: 'channel_attributes.info.locked',
        defaultMessage: 'This attribute cannot be changed after it is set',
    },
    raise_only: {
        id: 'channel_attributes.info.locked_raise_only',
        defaultMessage: 'This attribute can only be raised, never lowered',
    },
    lower_only: {
        id: 'channel_attributes.info.locked_lower_only',
        defaultMessage: 'This attribute can only be lowered, never raised',
    },
    permission: {
        id: 'channel_attributes.info.locked_permission',
        defaultMessage: 'You do not have permission to change this attribute',
    },
    unsupported_type: {
        id: 'channel_attributes.info.locked_unsupported',
        defaultMessage: 'This attribute cannot be changed on mobile',
    },
});

const messages = defineMessages({
    notSet: {
        id: 'channel_attributes.info.not_set',
        defaultMessage: 'Not set',
    },
    selectAValue: {
        id: 'channel_attributes.info.select_a_value',
        defaultMessage: 'Select a value',
    },
    enterAValue: {
        id: 'channel_attributes.info.enter_a_value',
        defaultMessage: 'Enter a value',
    },
    saveFailed: {
        id: 'channel_attributes.info.save_failed',
        defaultMessage: "Couldn't save {label}. Try again.",
    },
});

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        paddingVertical: 4,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        minHeight: ROW_MIN_HEIGHT,
    },
    pressed: {
        opacity: 0.72,
    },
    label: {
        color: theme.centerChannelColor,
        ...typography('Body', 200),
        flexShrink: 1,
    },
    labelMissing: {
        color: theme.errorTextColor,
    },
    value: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 4,
    },
    valueGroup: attributeChipGroupStyle,
    notSet: {
        color: changeOpacity(theme.centerChannelColor, 0.56),
        ...typography('Body', 200),
    },
    missingValue: {
        paddingVertical: 2,
        paddingHorizontal: 8,
        borderRadius: 4,
        backgroundColor: changeOpacity(theme.errorTextColor, 0.08),
        color: theme.errorTextColor,
        ...typography('Body', 75, 'SemiBold'),
    },
    chevron: {
        color: changeOpacity(theme.centerChannelColor, 0.56),
        fontSize: 18,
    },
    lock: {
        color: changeOpacity(theme.centerChannelColor, 0.56),
        marginTop: 2,
        ...typography('Body', 75),
    },
    error: {
        color: theme.errorTextColor,
        marginTop: 2,
        ...typography('Body', 75),
    },
}));

type Props = {
    attribute: ResolvedChannelAttribute;
    editability: AttributeEditability;
    showLockReason: boolean;

    // A required value the viewer must still set; shown in red, like the webapp.
    missing: boolean;

    failed: boolean;
    onPress: (fieldId: string) => void;
};

const AttributeRow = ({attribute, editability, showLockReason, missing, failed, onPress}: Props) => {
    const theme = useTheme();
    const intl = useIntl();
    const styles = getStyleSheet(theme);

    const {field, displayValue, displayValues} = attribute;
    const label = getPropertyFieldLabel(field);
    const testID = `channel_info.attributes.${field.name}`;

    const handlePress = useCallback(() => onPress(field.id), [field.id, onPress]);

    let emptyMessage = messages.notSet;
    if (missing) {
        emptyMessage = field.type === 'text' ? messages.enterAValue : messages.selectAValue;
    }

    const value = (
        <View style={styles.value}>
            {displayValue ? (
                <View style={styles.valueGroup}>
                    {displayValues.map((entry, index) => (
                        <AttributeChip
                            key={`${field.id}-${index}`}
                            label={label}
                            value={entry.value}
                            color={entry.color}
                            announceLabel={false}
                            testID={displayValues.length > 1 ? `${testID}.chip.${index}` : `${testID}.chip`}
                        />
                    ))}
                </View>
            ) : (
                <FormattedText
                    {...emptyMessage}
                    style={missing ? styles.missingValue : styles.notSet}
                    testID={missing ? `${testID}.missing` : `${testID}.not_set`}
                />
            )}
            {editability.editable && (
                <CompassIcon
                    name='chevron-right'
                    style={styles.chevron}
                />
            )}
        </View>
    );

    const content = (
        <>
            <Text
                style={missing ? [styles.label, styles.labelMissing] : styles.label}
                numberOfLines={1}
            >
                {label}
            </Text>
            {value}
        </>
    );

    return (
        <View
            style={styles.container}
            testID={testID}
        >
            {editability.editable ? (
                <Pressable
                    onPress={handlePress}
                    style={({pressed}) => [styles.row, pressed && styles.pressed]}
                    accessibilityRole='button'
                    accessibilityLabel={`${label}: ${displayValue || intl.formatMessage(emptyMessage)}`}
                    testID={`${testID}.edit`}
                >
                    {content}
                </Pressable>
            ) : (
                <View style={styles.row}>{content}</View>
            )}

            {!editability.editable && showLockReason && (
                <FormattedText
                    {...lockReasons[editability.reason]}
                    style={styles.lock}
                    testID={`${testID}.lock`}
                />
            )}

            {failed && (
                <FormattedText
                    {...messages.saveFailed}
                    values={{label}}
                    style={styles.error}
                    accessibilityRole='alert'
                    testID={`${testID}.error`}
                />
            )}
        </View>
    );
};

export default AttributeRow;
