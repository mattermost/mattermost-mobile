// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Text, View} from 'react-native';

import {executeDialogAction} from '@actions/remote/integrations';
import Button from '@components/button';
import Markdown from '@components/markdown';
import {Screens} from '@constants';
import {SNACK_BAR_TYPE} from '@constants/snack_bar';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {usePreventDoubleTap} from '@hooks/utils';
import {showSnackBar} from '@utils/snack_bar';
import {makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

type Props = {
    field: AppField;
    testID: string;

    // Renders an extra-small button with no description, for tight spaces
    // like a grid cell.
    compact?: boolean;
};

const messages = defineMessages({
    actionFailed: {
        id: 'interactive_dialog.action_button.error',
        defaultMessage: 'Action failed',
    },
});

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({

    // Sized to its label and left-aligned, so it reads as one more control in
    // the form rather than the bottom button that finishes it.
    container: {alignItems: 'flex-start', marginTop: 15, marginBottom: 10, marginLeft: 15, marginRight: 15},

    compactContainer: {alignItems: 'center', marginHorizontal: 6},

    // Description beside the button; it takes the remaining width and wraps.
    row: {flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: 8},
    description: {flex: 1, minWidth: 0},
    descriptionText: {color: theme.centerChannelColor, ...typography('Body', 100, 'Regular')},
    errorText: {color: theme.errorTextColor, marginTop: 4, ...typography('Body', 75, 'Regular')},
}));

const AppsFormActionButton = ({field, testID, compact}: Props) => {
    const theme = useTheme();
    const intl = useIntl();
    const serverUrl = useServerUrl();
    const style = getStyleSheet(theme);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const handlePress = usePreventDoubleTap(useCallback(async () => {
        if (!field.action_button_url) {
            return;
        }

        setLoading(true);
        setError(undefined);

        const result = await executeDialogAction(serverUrl, field.action_button_url, field.action_button_context);

        setLoading(false);
        if ('error' in result) {
            // A grid cell has no room for an error line, so it reports the way
            // the grid's actions menu does.
            if (compact) {
                showSnackBar({barType: SNACK_BAR_TYPE.DIALOG_ACTION_ERROR});
            } else {
                setError(intl.formatMessage(messages.actionFailed));
            }
        }
    }, [field.action_button_url, field.action_button_context, serverUrl, intl, compact]));

    const button = (
        <Button
            onPress={handlePress}
            text={field.modal_label || field.label || ''}
            theme={theme}
            size={compact ? 'xs' : undefined}
            emphasis='tertiary'
            showLoader={loading}
            disabled={loading || Boolean(field.readonly) || !field.action_button_url}
            testID={testID}
        />
    );

    if (compact) {
        return <View style={style.compactContainer}>{button}</View>;
    }

    return (
        <View style={style.container}>
            {field.description ? (
                <View style={style.row}>
                    <View
                        style={style.description}
                        testID={`${testID}.description`}
                    >
                        <Markdown
                            value={field.description}
                            baseTextStyle={style.descriptionText}
                            location={Screens.APPS_FORM}
                            disableAtMentions={true}
                            theme={theme}
                        />
                    </View>
                    {button}
                </View>
            ) : button}
            {error && (
                <Text style={style.errorText}>{error}</Text>
            )}
        </View>
    );
};

AppsFormActionButton.displayName = 'AppsFormActionButton';

export default AppsFormActionButton;
