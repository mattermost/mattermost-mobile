// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo} from 'react';
import {View, TextInput, Platform, type KeyboardTypeOptions, type TextInputProps} from 'react-native';

import {useTheme} from '@context/theme';
import {
    changeOpacity,
    makeStyleSheetFromTheme,
    getKeyboardAppearanceFromTheme,
} from '@utils/theme';

import Footer from './footer';
import Label from './label';

import type {AvailableScreens} from '@typings/screens/navigation';

const getStyleSheet = makeStyleSheetFromTheme((theme) => {
    const input = {
        color: theme.centerChannelColor,
        fontSize: 14,
        paddingHorizontal: 15,
    };

    return {
        inputContainer: {
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderTopColor: changeOpacity(theme.centerChannelColor, 0.1),
            borderBottomColor: changeOpacity(theme.centerChannelColor, 0.1),
            backgroundColor: theme.centerChannelBg,
        },
        input: {
            ...input,
            height: 40,
        },
        multiline: {
            ...input,
            paddingTop: 10,
            paddingBottom: 13,
            height: 125,
        },
        disabled: {
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.1),
        },
        compact: {
            paddingHorizontal: 8,
        },
        compactContainer: {
            borderTopWidth: 0,
            borderBottomWidth: 0,
            backgroundColor: 'transparent',
        },
    };
});

type Props = {
    label: string;

    // Names the input for assistive tech when the visible label is suppressed
    // (e.g. a grid cell, where the column header carries the name instead).
    accessibilityLabel?: string;
    placeholder?: string;
    helpText?: string;
    errorText?: string;
    disabled: boolean;
    disabledText?: string;
    maxLength?: number;
    optional: boolean;
    onChange: (value: string) => void;
    value?: string;
    multiline: boolean;
    keyboardType: KeyboardTypeOptions;
    secureTextEntry: boolean;
    textContentType?: TextInputProps['textContentType'];
    testID: string;
    location: AvailableScreens;

    // Borderless with narrower side padding, for a container that draws the
    // field's bounds itself, such as a grid cell.
    compact?: boolean;
    onFocus?: () => void;
    onBlur?: () => void;
}
function TextSetting({
    label,
    accessibilityLabel,
    placeholder,
    helpText,
    errorText,
    disabled,
    disabledText,
    maxLength,
    optional,
    onChange,
    value,
    multiline,
    keyboardType,
    secureTextEntry,
    textContentType,
    testID,
    location,
    compact,
    onFocus,
    onBlur,
}: Props) {
    const theme = useTheme();
    const style = getStyleSheet(theme);

    const inputContainerStyle = useMemo(() => [
        style.inputContainer,
        compact && style.compactContainer,
        disabled && style.disabled,
    ], [style, compact, disabled]);
    const inputStyle = useMemo(() => {
        const base = multiline ? style.multiline : style.input;
        return compact ? [base, style.compact] : base;
    }, [multiline, compact, style]);

    const actualKeyboardType: KeyboardTypeOptions = keyboardType === 'url' ? Platform.select({android: 'default', default: 'url'}) : keyboardType;

    return (
        <View testID={testID}>
            {label && (
                <Label
                    label={label}
                    optional={optional}
                    testID={testID}
                />
            )}
            <View style={inputContainerStyle}>
                <View>
                    <TextInput
                        allowFontScaling={true}
                        accessibilityLabel={accessibilityLabel}
                        value={value}
                        placeholder={placeholder}
                        placeholderTextColor={changeOpacity(theme.centerChannelColor, 0.5)}
                        onChangeText={onChange}
                        onFocus={onFocus}
                        onBlur={onBlur}
                        style={inputStyle}
                        autoCapitalize='none'
                        autoCorrect={false}
                        maxLength={maxLength}
                        editable={!disabled}
                        underlineColorAndroid='transparent'
                        disableFullscreenUI={true}
                        multiline={multiline}
                        keyboardType={actualKeyboardType}
                        secureTextEntry={secureTextEntry}
                        textContentType={textContentType}
                        keyboardAppearance={getKeyboardAppearanceFromTheme(theme)}
                        testID={`${testID}.input`}
                    />
                </View>
            </View>
            <View>
                <Footer
                    disabled={disabled}
                    disabledText={disabledText}
                    errorText={errorText}
                    helpText={helpText}
                    location={location}
                />
            </View>
        </View>
    );
}

export default TextSetting;
