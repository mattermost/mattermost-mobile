// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {type ComponentProps} from 'react';
import {Platform, View, type KeyboardTypeOptions, type TextInputProps} from 'react-native';

import FloatingAutocompleteSelector from '@components/floating_input/floating_autocomplete_selector';
import FloatingTextInput from '@components/floating_input/floating_text_input_label';
import Markdown from '@components/markdown';
import {Screens} from '@constants';
import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import InsetFieldContainer from './inset_field_container';

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    helpTextContainer: {
        marginTop: 4,
    },
    helpText: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
        ...typography('Body', 75),
    },
}));

const requiredLabel = (label: string, required: boolean) => (required && label ? `${label} *` : label);

const HelpText = ({value}: {value?: string}) => {
    const theme = useTheme();
    const style = getStyleSheet(theme);

    if (!value) {
        return null;
    }

    return (
        <View style={style.helpTextContainer}>
            <Markdown
                baseTextStyle={style.helpText}
                disableAtMentions={true}
                location={Screens.APPS_FORM}
                value={value}
                theme={theme}
            />
        </View>
    );
};

type TextFieldProps = {
    label: string;
    required: boolean;
    placeholder?: string;
    helpText?: string;
    errorText?: string;
    value: string;
    onChange: (value: string) => void;
    maxLength: number;
    multiline: boolean;
    keyboardType: KeyboardTypeOptions;
    secureTextEntry: boolean;
    textContentType?: TextInputProps['textContentType'];
    disabled: boolean;
    testID: string;
};

export const InsetTextField = ({
    label,
    required,
    placeholder,
    helpText,
    errorText,
    value,
    onChange,
    maxLength,
    multiline,
    keyboardType,
    secureTextEntry,
    textContentType,
    disabled,
    testID,
}: TextFieldProps) => {
    const theme = useTheme();
    const actualKeyboardType: KeyboardTypeOptions = keyboardType === 'url' ? Platform.select({android: 'default', default: 'url'}) : keyboardType;

    return (
        <InsetFieldContainer testID={testID}>
            <FloatingTextInput
                label={requiredLabel(label, required)}
                placeholder={placeholder}
                error={errorText}
                value={value}
                onChangeText={onChange}
                maxLength={maxLength}
                multiline={multiline}
                keyboardType={actualKeyboardType}
                secureTextEntry={secureTextEntry}
                textContentType={textContentType}
                editable={!disabled}
                rawInput={true}
                disableFullscreenUI={true}
                theme={theme}
                testID={`${testID}.input`}
            />
            <HelpText value={helpText}/>
        </InsetFieldContainer>
    );
};

type SelectFieldProps = Omit<ComponentProps<typeof FloatingAutocompleteSelector>, 'label' | 'testID'> & {
    label: string;
    required: boolean;
    helpText?: string;
    testID: string;
};

export const InsetSelectField = ({label, required, helpText, testID, ...selectorProps}: SelectFieldProps) => (
    <InsetFieldContainer testID={testID}>
        <View testID={`${testID}.select.button`}>
            <FloatingAutocompleteSelector
                {...selectorProps}
                label={requiredLabel(label, required)}
                testID={testID}
            />
        </View>
        <HelpText value={helpText}/>
    </InsetFieldContainer>
);
