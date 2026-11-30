// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo} from 'react';
import {View, Text, Switch} from 'react-native';

import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';

import Footer from './footer';
import Label from './label';

import type {AvailableScreens} from '@typings/screens/navigation';

type Props = {
    label?: string;

    // Names the switch for assistive tech when the visible label is suppressed
    // (e.g. a grid cell, where the column header carries the name instead).
    accessibilityLabel?: string;
    value?: boolean;
    placeholder?: string;
    helpText?: string;
    errorText?: string;
    disabledText?: string;
    optional?: boolean;
    disabled?: boolean;
    onChange: (value: boolean) => void;
    testID: string;
    location: AvailableScreens;
    labelPosition?: 'before' | 'after';

    // A grid cell: the column header carries the name and the row screen
    // carries the hint. Only the switch fits the fixed cell width.
    compact?: boolean;
}

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        inputContainer: {
            backgroundColor: theme.centerChannelBg,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 15,
            paddingVertical: 10,
            minHeight: 40,
        },
        disabled: {
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.1),
        },
        placeholderText: {
            color: changeOpacity(theme.centerChannelColor, 0.5),
            fontSize: 15,
            width: '80%',
            flexWrap: 'wrap',
        },
        separator: {
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.1),
            height: 1,
            width: '100%',
        },

        // No 80% placeholder and no side padding stacked on a cell that is
        // already clipping overflow. The switch alone fits the first column.
        compactContainer: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 12,
        },
    };
});

function BoolSetting({
    label,
    accessibilityLabel,
    value,
    placeholder,
    helpText,
    errorText,
    disabledText,
    optional = false,
    disabled = false,
    onChange,
    testID,
    location,
    labelPosition,
    compact = false,
}: Props) {
    const theme = useTheme();
    const style = getStyleSheet(theme);

    const inputContainerStyle = useMemo(() => (disabled ? [style.inputContainer, style.disabled] : style.inputContainer), [style, disabled]);

    const placeholderTextEl = (
        <Text style={style.placeholderText}>
            {placeholder}
        </Text>
    );
    const switchEl = (
        <Switch
            accessibilityLabel={accessibilityLabel}
            onValueChange={onChange}
            value={value}
            disabled={disabled}
            testID={`${testID}.toggled.${value}.button`}
        />
    );

    if (compact) {
        return (
            <View style={style.compactContainer}>
                {switchEl}
            </View>
        );
    }

    return (
        <>
            {label && (
                <>
                    <Label
                        label={label}
                        optional={optional}
                        testID={testID}
                    />
                    <View style={style.separator}/>
                </>
            )}
            <View style={inputContainerStyle}>
                {labelPosition === 'after' ? (
                    <>
                        {switchEl}
                        {placeholderTextEl}
                    </>
                ) : (
                    <>
                        {placeholderTextEl}
                        {switchEl}
                    </>
                )}
            </View>
            <View style={style.separator}/>
            <View>
                <Footer
                    disabled={disabled}
                    disabledText={disabledText}
                    errorText={errorText}
                    helpText={helpText}
                    location={location}
                />
            </View>
        </>
    );
}

export default BoolSetting;
