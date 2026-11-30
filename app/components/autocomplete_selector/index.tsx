// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import React, {useCallback, useEffect, useState} from 'react';
import {type IntlShape, useIntl} from 'react-intl';
import {Text, View, type StyleProp, type TextStyle, type ViewStyle} from 'react-native';

import CompassIcon from '@components/compass_icon';
import Footer from '@components/settings/footer';
import Label from '@components/settings/label';
import TouchableWithFeedback from '@components/touchable_with_feedback';
import {Screens, View as ViewConstants} from '@constants';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import DatabaseManager from '@database/manager';
import {usePreventDoubleTap} from '@hooks/utils';
import NetworkManager from '@managers/network_manager';
import {getActiveServerUrl} from '@queries/app/servers';
import {getChannelById} from '@queries/servers/channel';
import {getUserById, observeTeammateNameDisplay} from '@queries/servers/user';
import {navigateToScreen} from '@screens/navigation';
import SettingsStore from '@store/settings_store';
import {logDebug} from '@utils/log';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {secureGetFromRecord} from '@utils/types';
import {typography} from '@utils/typography';
import {displayUsername} from '@utils/user';

import type {WithDatabaseArgs} from '@typings/database/database';
import type {AvailableScreens} from '@typings/screens/navigation';

export type Selection = DialogOption | Channel | UserProfile | DialogOption[] | Channel[] | UserProfile[];

type AutoCompleteSelectorProps = {
    dataSource?: string;
    disabled?: boolean;
    errorText?: string;
    getDynamicOptions?: (userInput?: string) => Promise<DialogOption[]>;
    helpText?: string;
    label?: string;

    // Names the selector for assistive tech when the visible label is
    // suppressed (e.g. a grid cell, where the column header carries the name).
    accessibilityLabel?: string;
    onSelected?: (value: SelectedDialogOption) => void;
    optional?: boolean;
    options?: DialogOption[];
    placeholder?: string;
    roundedBorders?: boolean;
    selected?: SelectedDialogValue;
    teammateNameDisplay: string;
    isMultiselect?: boolean;
    testID: string;
    location: AvailableScreens;

    // Interim solution not to rewrite this component nor
    // break any existing features that rely on it, until
    // we apply blocks in all integration surfaces.
    omitMargins?: boolean;

    // Drops the margins and the field's own border so a container (a grid
    // cell) can box it, and uses the cell's smaller text.
    compact?: boolean;
}

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => {
    const input = {
        borderWidth: 1,
        borderColor: changeOpacity(theme.centerChannelColor, 0.1),
        backgroundColor: changeOpacity(theme.centerChannelBg, 0.9),
        paddingLeft: 10,
        paddingRight: 30,
        paddingVertical: 7,
        height: 40,
    };
    const baseText = {
        ...typography('Body', 200),
        color: theme.centerChannelColor,
    };

    return {
        container: {
            width: '100%',
            marginBottom: 2,
            marginRight: 8,
            marginTop: 10,
        },
        roundedInput: {
            ...input,
            borderRadius: 5,
        },
        input,
        dropdownPlaceholder: {
            ...baseText,
        },
        dropdownSelected: {
            ...baseText,
        },
        icon: {
            position: 'absolute',
            top: 10,
            right: 12,
        },
        disabled: {
            opacity: 0.5,
        },
        noMargins: {
            marginBottom: 0,
            marginRight: 0,
            marginTop: 0,
        },
        compactInput: {
            height: 40,
            justifyContent: 'center',
            paddingLeft: 10,
            paddingRight: 30,
        },
        compactText: {
            ...typography('Body', 100),
            color: theme.centerChannelColor,
        },
        compactPlaceholder: {
            color: changeOpacity(theme.centerChannelColor, 0.48),
        },
        compactIcon: {
            position: 'absolute',
            top: 11,
            right: 6,
        },
    };
});

async function getItemName(serverUrl: string, selected: string, teammateNameDisplay: string, intl: IntlShape, dataSource?: string, options?: DialogOption[]): Promise<string> {
    if (!selected) {
        return '';
    }

    const database = secureGetFromRecord(DatabaseManager.serverDatabases, serverUrl)?.database;

    switch (dataSource) {
        case ViewConstants.DATA_SOURCE_USERS: {
            if (!database) {
                return intl.formatMessage({id: 'channel_loader.someone', defaultMessage: 'Someone'});
            }

            const user = await getUserById(database, selected);
            return displayUsername(user, intl.locale, teammateNameDisplay, true);
        }
        case ViewConstants.DATA_SOURCE_CHANNELS: {
            if (!database) {
                return intl.formatMessage({id: 'autocomplete_selector.unknown_channel', defaultMessage: 'Unknown channel'});
            }

            const channel = await getChannelById(database, selected);

            if (channel?.displayName) {
                return channel.displayName;
            }

            // If channel not found locally, try to fetch from server
            try {
                const activeServerUrl = await getActiveServerUrl();
                if (activeServerUrl) {
                    const client = NetworkManager.getClient(activeServerUrl);
                    const serverChannel = await client.getChannel(selected);
                    return serverChannel?.display_name || intl.formatMessage({id: 'autocomplete_selector.unknown_channel', defaultMessage: 'Unknown channel'});
                }
            } catch (error) {
                logDebug('[AutoCompleteSelector.getItemName] Failed to fetch channel from server', error);
            }

            return intl.formatMessage({id: 'autocomplete_selector.unknown_channel', defaultMessage: 'Unknown channel'});
        }
    }

    const option = options?.find((opt) => opt.value === selected);
    return option?.text || '';
}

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
    helpText,
    label,
    accessibilityLabel,
    onSelected,
    optional = false,
    options,
    placeholder,
    roundedBorders = true,
    selected,
    teammateNameDisplay,
    isMultiselect = false,
    testID,
    location,
    omitMargins = false,
    compact = false,
}: AutoCompleteSelectorProps) {
    const intl = useIntl();
    const theme = useTheme();
    const [itemText, setItemText] = useState('');
    const style = getStyleSheet(theme);
    const title = placeholder || intl.formatMessage({id: 'mobile.action_menu.select', defaultMessage: 'Select an option'});
    const serverUrl = useServerUrl();

    const handleSelect = useCallback((newSelection?: Selection) => {
        if (!newSelection) {
            return;
        }

        if (!Array.isArray(newSelection)) {
            const selectedOption = getTextAndValueFromSelectedItem(newSelection, teammateNameDisplay, intl.locale, dataSource);
            setItemText(selectedOption.text);

            if (onSelected) {
                onSelected(selectedOption);
            }
            return;
        }

        const selectedOptions = newSelection.map((option) => getTextAndValueFromSelectedItem(option, teammateNameDisplay, intl.locale, dataSource));
        setItemText(selectedOptions.map((option) => option.text).join(', '));
        if (onSelected) {
            onSelected(selectedOptions);
        }
    }, [teammateNameDisplay, intl, dataSource, onSelected]);

    const goToSelectorScreen = usePreventDoubleTap(useCallback((() => {
        SettingsStore.setIntegrationsSelectCallback(handleSelect);
        SettingsStore.setIntegrationsDynamicOptionsCallback(getDynamicOptions);
        navigateToScreen(Screens.INTEGRATION_SELECTOR, {dataSource, options, selected, title, isMultiselect});
    }), [handleSelect, getDynamicOptions, dataSource, options, selected, title, isMultiselect]));

    // Handle the text for the default value.
    useEffect(() => {
        if (!selected) {
            return;
        }

        if (!Array.isArray(selected)) {
            getItemName(serverUrl, selected, teammateNameDisplay, intl, dataSource, options).then((res) => setItemText(res));
            return;
        }

        const namePromises = [];
        for (const item of selected) {
            namePromises.push(getItemName(serverUrl, item, teammateNameDisplay, intl, dataSource, options));
        }
        Promise.all(namePromises).then((names) => {
            setItemText(names.join(', '));
        });
    }, [dataSource, teammateNameDisplay, intl, options, selected, serverUrl]);

    let inputStyle: StyleProp<ViewStyle> = roundedBorders ? style.roundedInput : style.input;
    let textStyle: StyleProp<TextStyle> = itemText ? style.dropdownSelected : style.dropdownPlaceholder;
    if (compact) {
        inputStyle = style.compactInput;
        textStyle = [style.compactText, !itemText && style.compactPlaceholder];
    }

    return (
        <View style={[style.container, (omitMargins || compact) && style.noMargins]}>
            {Boolean(label) && (
                <Label
                    label={label!}
                    optional={optional}
                    testID={testID}
                />
            )}
            <TouchableWithFeedback
                accessibilityLabel={accessibilityLabel}

                // With an explicit label the child text no longer names the
                // control, so announce the current selection as the value.
                accessibilityValue={accessibilityLabel ? {text: itemText || title} : undefined}
                disabled={disabled}
                onPress={goToSelectorScreen}
                style={disabled ? style.disabled : null}
                type='opacity'
                testID={`${testID}.select.button`}
            >
                <View style={inputStyle}>
                    <Text
                        numberOfLines={1}
                        style={textStyle}
                    >
                        {itemText || title}
                    </Text>
                    <CompassIcon
                        name='chevron-down'
                        size={compact ? 18 : 20}
                        color={changeOpacity(theme.centerChannelColor, compact ? 0.48 : 0.5)}
                        style={compact ? style.compactIcon : style.icon}
                    />
                </View>
            </TouchableWithFeedback>
            <Footer
                disabled={disabled}
                helpText={helpText}
                errorText={errorText}
                location={location}
            />
        </View>
    );
}

const withTeammateNameDisplay = withObservables([], ({database}: WithDatabaseArgs) => {
    return {
        teammateNameDisplay: observeTeammateNameDisplay(database),
    };
});

export default withDatabase(withTeammateNameDisplay(AutoCompleteSelector));
