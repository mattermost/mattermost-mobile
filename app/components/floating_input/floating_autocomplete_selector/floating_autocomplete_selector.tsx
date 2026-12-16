// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useIntl} from 'react-intl';
import {Text, View, type StyleProp, type TextStyle, type ViewStyle} from 'react-native';

import {getItemName} from '@components/autocomplete_selector';
import CompassIcon from '@components/compass_icon';
import {Screens, View as ViewConstants} from '@constants';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {usePreventDoubleTap} from '@hooks/utils';
import {navigateToScreen} from '@screens/navigation';
import SettingsStore from '@store/settings_store';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';
import {displayUsername} from '@utils/user';

import FloatingInputContainer from '../floating_input_container';

type Selection = DialogOption | Channel | UserProfile | DialogOption[] | Channel[] | UserProfile[];

type AutoCompleteSelectorProps = {
    dataSource?: string;
    disabled?: boolean;
    errorText?: string;
    getDynamicOptions?: (userInput?: string) => Promise<DialogOption[]>;
    label: string;
    onSelected?: (value: SelectedDialogOption) => void;
    options?: DialogOption[];
    placeholder?: string;
    selected?: SelectedDialogValue;
    teammateNameDisplay: string;
    isMultiselect?: boolean;
    testID: string;
}

const INPUT_HEIGHT = 48;

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        input: {
            backgroundColor: changeOpacity(theme.centerChannelBg, 0.9),
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            flex: 1,
        },
        dropdownPlaceholder: {
            color: changeOpacity(theme.centerChannelColor, 0.5),
        },
        dropdownText: {
            ...typography('Body', 200),
            color: theme.centerChannelColor,
        },
        disabled: {
            opacity: 0.5,
        },
    };
});

function getTextAndValueFromSelectedItem(item: Selection, teammateNameDisplay: string, locale: string, dataSource?: string) {
    if (dataSource === ViewConstants.DATA_SOURCE_USERS) {
        const user = item as UserProfile;
        return {text: displayUsername(user, locale, teammateNameDisplay), value: user.id};
    } else if (dataSource === ViewConstants.DATA_SOURCE_CHANNELS) {
        const channel = item as Channel;
        return {text: channel.display_name, value: channel.id};
    }
    return item as DialogOption;
}

function AutoCompleteSelector({
    dataSource,
    disabled = false,
    errorText,
    getDynamicOptions,
    label,
    onSelected,
    options,
    placeholder,
    selected,
    teammateNameDisplay,
    isMultiselect = false,
    testID,
}: AutoCompleteSelectorProps) {
    const intl = useIntl();
    const theme = useTheme();
    const [itemText, setItemText] = useState('');
    const style = getStyleSheet(theme);
    const title = placeholder || intl.formatMessage({id: 'mobile.action_menu.select', defaultMessage: 'Select an option'});
    const serverUrl = useServerUrl();
    const hasSelected = Boolean(itemText);

    const focusedLabel = Boolean(placeholder || hasSelected);

    // Names of users and channels picked here. Looking one up again can fail
    // (a channel outside the local database), and the pick already named it.
    // Keyed by source as well, so a field that changes source on a refresh
    // never shows another source's name.
    const pickedNamesRef = useRef(new Map<string, string>());
    const namesPicked = dataSource === ViewConstants.DATA_SOURCE_USERS || dataSource === ViewConstants.DATA_SOURCE_CHANNELS;
    const rememberPicked = useCallback((picked: Array<{text: string; value: string}>) => {
        if (namesPicked) {
            for (const {text, value} of picked) {
                pickedNamesRef.current.set(`${dataSource}:${value}`, text);
            }
        }
    }, [dataSource, namesPicked]);

    const handleSelect = useCallback((newSelection?: Selection) => {
        if (!newSelection) {
            return;
        }

        if (!Array.isArray(newSelection)) {
            const selectedOption = getTextAndValueFromSelectedItem(newSelection, teammateNameDisplay, intl.locale, dataSource);
            rememberPicked([selectedOption]);
            setItemText(selectedOption.text);

            if (onSelected) {
                onSelected(selectedOption);
            }
            return;
        }

        const selectedOptions = newSelection.map((option) => getTextAndValueFromSelectedItem(option, teammateNameDisplay, intl.locale, dataSource));
        rememberPicked(selectedOptions);
        setItemText(selectedOptions.map((option) => option.text).join(', '));
        if (onSelected) {
            onSelected(selectedOptions);
        }
    }, [teammateNameDisplay, intl, dataSource, onSelected, rememberPicked]);

    const goToSelectorScreen = usePreventDoubleTap(useCallback((() => {
        SettingsStore.setIntegrationsDynamicOptionsCallback(getDynamicOptions);
        SettingsStore.setIntegrationsSelectCallback(handleSelect);
        const passProps = {dataSource, options, selected, title, isMultiselect};
        navigateToScreen(Screens.INTEGRATION_SELECTOR, passProps);
    }), [title, dataSource, handleSelect, options, getDynamicOptions, selected, isMultiselect]));

    // Follows the controlled value, so a refreshed or cleared selection shows
    // what the form will submit.
    useEffect(() => {
        if (!selected || (Array.isArray(selected) && !selected.length)) {
            setItemText('');
            return undefined;
        }

        let cancelled = false;
        const items = Array.isArray(selected) ? selected : [selected];
        Promise.all(items.map((item) => (namesPicked ? pickedNamesRef.current.get(`${dataSource}:${item}`) : undefined) ?? getItemName(serverUrl, item, teammateNameDisplay, intl, dataSource, options))).then((names) => {
            if (!cancelled) {
                setItemText(names.join(', '));
            }
        });
        return () => {
            cancelled = true;
        };
    }, [dataSource, namesPicked, teammateNameDisplay, intl, options, selected, serverUrl]);

    const inputStyle = useMemo(() => {
        const res: StyleProp<ViewStyle> = [style.input];
        if (disabled) {
            res.push(style.disabled);
        }

        return res;
    }, [disabled, style.disabled, style.input]);

    const dropdownTextStyle = useMemo(() => {
        const res: StyleProp<TextStyle> = [style.dropdownText];
        if (!hasSelected) {
            res.push(style.dropdownPlaceholder);
        }

        return res;
    }, [hasSelected, style.dropdownPlaceholder, style.dropdownText]);

    return (
        <FloatingInputContainer
            hasValue={Boolean(itemText)}
            defaultHeight={INPUT_HEIGHT}
            label={label}
            error={errorText}
            hideErrorIcon={true}
            theme={theme}
            focus={goToSelectorScreen}
            focused={false}
            focusedLabel={focusedLabel}
            editable={!disabled}
            testID={testID}
        >
            <View style={inputStyle}>
                <Text
                    numberOfLines={1}
                    style={dropdownTextStyle}
                >
                    {itemText || placeholder}
                </Text>
                <CompassIcon
                    name='chevron-down'
                    size={20}
                    color={changeOpacity(theme.centerChannelColor, 0.5)}
                />
            </View>
        </FloatingInputContainer>
    );
}

export default AutoCompleteSelector;
