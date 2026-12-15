// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useMemo, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import {executeDialogAction} from '@actions/remote/integrations';
import CompassIcon, {isCompassIconName} from '@components/compass_icon';
import FormattedText from '@components/formatted_text';
import Loading from '@components/loading';
import Markdown from '@components/markdown';
import {Screens} from '@constants';
import {SNACK_BAR_TYPE} from '@constants/snack_bar';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {usePreventDoubleTap} from '@hooks/utils';
import {DANGER_STYLE, getDialogStyleColor} from '@utils/dialog_style';
import {showSnackBar} from '@utils/snack_bar';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

const ICON_SIZE = 20;

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    section: {
        gap: 12,
        marginTop: 24,
    },
    heading: {
        color: theme.centerChannelColor,
        marginHorizontal: 20,
        ...typography('Heading', 100, 'SemiBold'),
    },
    card: {
        backgroundColor: theme.centerChannelBg,
        borderColor: changeOpacity(theme.centerChannelColor, 0.16),
        borderRadius: 8,
        borderWidth: 1,
        marginHorizontal: 20,
        overflow: 'hidden',
    },
    dangerCard: {
        backgroundColor: changeOpacity(theme.errorTextColor, 0.08),
        borderColor: changeOpacity(theme.errorTextColor, 0.16),
    },
    item: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 8,
        minHeight: 48,
        paddingHorizontal: 16,
    },
    itemPressed: {
        backgroundColor: changeOpacity(theme.buttonBg, 0.08),
    },
    dangerItemPressed: {
        backgroundColor: changeOpacity(theme.errorTextColor, 0.08),
    },
    separator: {
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.12),
        height: 1,
    },
    dangerSeparator: {
        backgroundColor: changeOpacity(theme.errorTextColor, 0.16),
    },
    labels: {
        flex: 1,
        paddingVertical: 12,
    },
    text: {
        color: theme.buttonBg,
        ...typography('Body', 200, 'SemiBold'),
    },
    description: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
        ...typography('Body', 75),
    },
}));

type ItemProps = {
    action: AppField;
};

const RowActionItem = ({action}: ItemProps) => {
    const theme = useTheme();
    const style = getStyleSheet(theme);
    const serverUrl = useServerUrl();
    const [running, setRunning] = useState(false);
    const disabled = Boolean(action.readonly) || !action.action_button_url;
    const isDanger = action.action_button_style === DANGER_STYLE;
    const color = disabled ? changeOpacity(theme.centerChannelColor, 0.32) : (getDialogStyleColor(action.action_button_style, theme) ?? theme.buttonBg);
    const icon = action.action_button_icon;
    const label = action.modal_label || action.label || action.name;
    const textStyle = useMemo(() => [style.text, {color}], [style.text, color]);

    const run = usePreventDoubleTap(useCallback(async () => {
        if (!action.action_button_url) {
            return;
        }
        setRunning(true);
        const result = await executeDialogAction(serverUrl, action.action_button_url, action.action_button_context);
        setRunning(false);
        if ('error' in result) {
            showSnackBar({barType: SNACK_BAR_TYPE.DIALOG_ACTION_ERROR});
        }
    }, [action.action_button_url, action.action_button_context, serverUrl]));

    return (
        <Pressable
            onPress={run}
            disabled={disabled || running}
            accessibilityRole='button'
            accessibilityLabel={label}
            accessibilityState={{disabled: disabled || running, busy: running}}
            style={({pressed}) => [style.item, pressed && (isDanger ? style.dangerItemPressed : style.itemPressed)]}
            testID={`apps_form_row_actions.${action.name}`}
        >
            {isCompassIconName(icon) && (
                <CompassIcon
                    name={icon}
                    size={ICON_SIZE}
                    color={color}
                    testID={`apps_form_row_actions.${action.name}.icon`}
                />
            )}
            <View style={style.labels}>
                <Text style={textStyle}>
                    {label}
                </Text>
                {Boolean(action.description) && (
                    <Markdown
                        baseTextStyle={style.description}
                        disableAtMentions={true}
                        location={Screens.APPS_FORM}
                        value={action.description}
                        theme={theme}
                    />
                )}
            </View>
            {running && <Loading size='small'/>}
        </Pressable>
    );
};

type CardProps = {
    actions: AppField[];
    danger?: boolean;
};

const ActionsCard = ({actions, danger = false}: CardProps) => {
    const theme = useTheme();
    const style = getStyleSheet(theme);

    return (
        <View
            style={[style.card, danger && style.dangerCard]}
            testID={danger ? 'apps_form_row_actions.danger' : 'apps_form_row_actions.default'}
        >
            {actions.map((action, index) => (
                <React.Fragment key={action.name}>
                    {index > 0 && <View style={[style.separator, danger && style.dangerSeparator]}/>}
                    <RowActionItem action={action}/>
                </React.Fragment>
            ))}
        </View>
    );
};

type Props = {
    actions: AppField[];

    // The grid container's actions_label, shared by all its rows.
    label?: string;
};

/**
 * A row's action buttons, set apart from its fields in their own section, so
 * they don't read as more inputs and none of them looks like the button that
 * finishes the form. Destructive actions get a card of their own, below the
 * rest, so they aren't one slip away from a harmless one.
 */
const AppsFormRowActions = ({actions, label}: Props) => {
    const theme = useTheme();
    const style = getStyleSheet(theme);
    const regular = actions.filter((a) => a.action_button_style !== DANGER_STYLE);
    const danger = actions.filter((a) => a.action_button_style === DANGER_STYLE);

    return (
        <View
            style={style.section}
            testID='apps_form_row_actions'
        >
            {label ? (
                <Text
                    style={style.heading}
                    testID='apps_form_row_actions.heading'
                >
                    {label}
                </Text>
            ) : (
                <FormattedText
                    id='interactive_dialog.row.actions'
                    defaultMessage='Actions'
                    style={style.heading}
                    testID='apps_form_row_actions.heading'
                />
            )}
            {regular.length > 0 && <ActionsCard actions={regular}/>}
            {danger.length > 0 && (
                <ActionsCard
                    actions={danger}
                    danger={true}
                />
            )}
        </View>
    );
};

export default AppsFormRowActions;
