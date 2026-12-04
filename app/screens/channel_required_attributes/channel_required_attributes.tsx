// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useRef, useState} from 'react';
import {defineMessage, defineMessages, useIntl} from 'react-intl';
import {Alert, ScrollView, Text} from 'react-native';
import {type Edge, SafeAreaView} from 'react-native-safe-area-context';

import {convertChannelToPrivate, unarchiveChannel} from '@actions/remote/channel';
import {refreshChannelAttributeData} from '@actions/remote/classification';
import Button from '@components/button';
import ChannelAttributeForm from '@components/channel_attribute_form';
import FormattedText from '@components/formatted_text';
import {Screens} from '@constants';
import {MISSING_REQUIRED_ATTRIBUTES_ERROR_ID} from '@constants/channel_attributes';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import useAndroidHardwareBackHandler from '@hooks/android_back_handler';
import useDidMount from '@hooks/did_mount';
import {requiredChannelAttributeMessages, useRequiredChannelAttributeValues} from '@hooks/required_channel_attribute_values';
import {usePreventDoubleTap} from '@hooks/utils';
import {navigateBack} from '@screens/navigation';
import {getFullErrorMessage, getServerError} from '@utils/errors';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import type ChannelModel from '@typings/database/models/servers/channel';
import type {RequiredAttributesToAsk} from '@utils/channel_attributes';

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    flex: {
        flex: 1,
    },
    content: {
        paddingHorizontal: 20,
        paddingVertical: 24,
        gap: 24,
    },
    description: {
        color: changeOpacity(theme.centerChannelColor, 0.72),
        ...typography('Body', 200),
    },
    notice: {
        color: changeOpacity(theme.centerChannelColor, 0.72),
        ...typography('Body', 100),
    },
    error: {
        color: theme.errorTextColor,
        ...typography('Body', 100),
    },
}));

export const ChannelRequiredAttributesAction = {
    CONVERT_PRIVATE: 'convert_private',
    UNARCHIVE: 'unarchive',
} as const;

// eslint-disable-next-line @typescript-eslint/no-redeclare -- TypeScript supports same-name type/value pairs as enum alternative
export type ChannelRequiredAttributesAction = typeof ChannelRequiredAttributesAction[keyof typeof ChannelRequiredAttributesAction];

export const channelRequiredAttributesTitles = defineMessages({
    convert_private: {
        id: 'channel_required_attributes.title.convert_private',
        defaultMessage: 'Convert to private channel',
    },
    unarchive: {
        id: 'channel_required_attributes.title.unarchive',
        defaultMessage: 'Unarchive channel',
    },
});

const descriptions = defineMessages({
    convert_private: {
        id: 'channel_required_attributes.description.convert_private',
        defaultMessage: 'Set the required attributes to convert {displayName} to a private channel. History and membership are preserved. Publicly shared files remain accessible to anyone with the link. Membership in a private channel is by invitation only. This can\'t be undone.',
    },
    unarchive: {
        id: 'channel_required_attributes.description.unarchive',
        defaultMessage: 'Set the required attributes to unarchive {displayName}.',
    },
});

const buttons = defineMessages({
    convert_private: {
        id: 'channel_required_attributes.button.convert_private',
        defaultMessage: 'Set and convert',
    },
    unarchive: {
        id: 'channel_required_attributes.button.unarchive',
        defaultMessage: 'Set and unarchive',
    },
});

// Shared with the convert option's alert path, which ends the same way.
export const convertPrivateSuccessMessage = defineMessage({
    id: 'channel_info.convert_private_success',
    defaultMessage: '{displayName} is now a private channel.',
});

const edges: Edge[] = ['bottom', 'left', 'right'];

type Props = {
    action: ChannelRequiredAttributesAction;
    channel?: ChannelModel;
    channelId: string;
    requiredToAsk: RequiredAttributesToAsk;
};

const ChannelRequiredAttributes = ({action, channel, channelId, requiredToAsk}: Props) => {
    const theme = useTheme();
    const styles = getStyleSheet(theme);
    const intl = useIntl();
    const {formatMessage} = intl;
    const serverUrl = useServerUrl();

    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const {values, onChange, allSet, propertyValues} = useRequiredChannelAttributeValues(requiredToAsk.fields);

    const isConvert = action === ChannelRequiredAttributesAction.CONVERT_PRIVATE;
    const displayName = channel?.displayName ?? '';
    const canSubmit = allSet && !requiredToAsk.blocked && !submitting;

    // After leaving the form, a late success must not pop the screens below it.
    const isMountedRef = useRef(true);

    // Best effort: the stored fields and values may be older than the server's.
    useDidMount(() => {
        isMountedRef.current = true;
        refreshChannelAttributeData(serverUrl, channelId);
        return () => {
            isMountedRef.current = false;
        };
    });

    useAndroidHardwareBackHandler(Screens.CHANNEL_REQUIRED_ATTRIBUTES, navigateBack);

    const onSubmit = usePreventDoubleTap(useCallback(async () => {
        if (!canSubmit) {
            return;
        }

        setSubmitting(true);
        setError('');

        const result = isConvert ? await convertChannelToPrivate(serverUrl, channelId, propertyValues) : await unarchiveChannel(serverUrl, channelId, propertyValues);
        if (result.error) {
            if (getServerError(result.error) === MISSING_REQUIRED_ATTRIBUTES_ERROR_ID) {
                const refreshed = await refreshChannelAttributeData(serverUrl, channelId);
                setError(refreshed.error ? getFullErrorMessage(refreshed.error, intl) : formatMessage(requiredChannelAttributeMessages.missingRequired));
            } else {
                setError(getFullErrorMessage(result.error, intl));
            }
            setSubmitting(false);
            return;
        }

        if (isConvert) {
            if (isMountedRef.current) {
                await navigateBack();
            }
            Alert.alert('', formatMessage(convertPrivateSuccessMessage, {displayName}));
            return;
        }

        if (!isMountedRef.current) {
            return;
        }

        // Back past Channel Settings to Channel Info, where unarchiving from Channel Settings lands.
        await navigateBack();
        await navigateBack();
    }, [canSubmit, channelId, displayName, formatMessage, intl, isConvert, propertyValues, serverUrl]));

    return (
        <SafeAreaView
            edges={edges}
            style={styles.flex}
            testID='channel_required_attributes.screen'
        >
            <ScrollView
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps='handled'
            >
                <Text
                    style={styles.description}
                    testID='channel_required_attributes.description'
                >
                    {formatMessage(descriptions[action], {displayName})}
                </Text>
                {requiredToAsk.fields.length > 0 &&
                    <ChannelAttributeForm
                        type={channel?.type}
                        fields={requiredToAsk.fields}
                        values={values}
                        onChange={onChange}
                    />
                }
                {requiredToAsk.flagged && !isConvert &&
                    <FormattedText
                        {...requiredChannelAttributeMessages.flaggedNotice}
                        style={styles.notice}
                        testID='channel_required_attributes.flagged_notice'
                    />
                }
                {requiredToAsk.blocked &&
                    <FormattedText
                        {...requiredChannelAttributeMessages.unsupportedRequired}
                        style={styles.error}
                        testID='channel_required_attributes.blocked_text'
                    />
                }
                <Button
                    onPress={onSubmit}
                    text={formatMessage(buttons[action])}
                    theme={theme}
                    size='lg'
                    disabled={!canSubmit}
                    isDestructive={isConvert}
                    showLoader={submitting}
                    testID='channel_required_attributes.confirm.button'
                />
                {Boolean(error) &&
                    <Text
                        style={styles.error}
                        testID='channel_required_attributes.error_text'
                    >
                        {error}
                    </Text>
                }
            </ScrollView>
        </SafeAreaView>
    );
};

export default ChannelRequiredAttributes;
