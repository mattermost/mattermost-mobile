// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import {executeDialogAction} from '@actions/remote/integrations';
import FormattedText from '@components/formatted_text';
import Loading from '@components/loading';
import {SNACK_BAR_TYPE} from '@constants/snack_bar';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {usePreventDoubleTap} from '@hooks/utils';
import {showSnackBar} from '@utils/snack_bar';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    section: {
        marginTop: 24,
    },
    heading: {
        color: theme.centerChannelColor,
        marginBottom: 8,
        marginHorizontal: 16,
        ...typography('Heading', 100, 'SemiBold'),
    },
    card: {
        backgroundColor: theme.centerChannelBg,
        borderColor: changeOpacity(theme.centerChannelColor, 0.16),
        borderRadius: 8,
        borderWidth: 1,
        marginHorizontal: 16,
        overflow: 'hidden',
    },
    item: {
        alignItems: 'center',
        flexDirection: 'row',
        minHeight: 48,
        paddingHorizontal: 16,
    },
    itemPressed: {
        backgroundColor: changeOpacity(theme.buttonBg, 0.08),
    },
    separator: {
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.12),
        height: 1,
    },
    text: {
        color: theme.buttonBg,
        flex: 1,
        ...typography('Body', 200, 'SemiBold'),
    },
    textDisabled: {
        color: changeOpacity(theme.centerChannelColor, 0.32),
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
            accessibilityState={{disabled: disabled || running, busy: running}}
            style={({pressed}) => [style.item, pressed && style.itemPressed]}
            testID={`apps_form_row_actions.${action.name}`}
        >
            <Text style={[style.text, disabled && style.textDisabled]}>
                {action.modal_label || action.label || action.name}
            </Text>
            {running && <Loading size='small'/>}
        </Pressable>
    );
};

type Props = {
    actions: AppField[];
};

/**
 * A row's action buttons, set apart from its fields in their own section, so
 * they don't read as more inputs and none of them looks like the button that
 * finishes the form.
 */
const AppsFormRowActions = ({actions}: Props) => {
    const theme = useTheme();
    const style = getStyleSheet(theme);

    return (
        <View
            style={style.section}
            testID='apps_form_row_actions'
        >
            <FormattedText
                id='interactive_dialog.row.actions'
                defaultMessage='Actions'
                style={style.heading}
            />
            <View style={style.card}>
                {actions.map((action, index) => (
                    <React.Fragment key={action.name}>
                        {index > 0 && <View style={style.separator}/>}
                        <RowActionItem action={action}/>
                    </React.Fragment>
                ))}
            </View>
        </View>
    );
};

export default AppsFormRowActions;
