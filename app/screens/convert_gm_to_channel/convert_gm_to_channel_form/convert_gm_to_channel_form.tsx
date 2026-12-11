// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useMemo, useState} from 'react';
import {useIntl} from 'react-intl';
import {ScrollView, Text} from 'react-native';

import {convertGroupMessageToPrivateChannel, switchToChannelById} from '@actions/remote/channel';
import {refreshChannelAttributeData} from '@actions/remote/classification';
import Button from '@components/button';
import ChannelAttributeForm from '@components/channel_attribute_form';
import FormattedText from '@components/formatted_text';
import {General, ServerErrors} from '@constants';
import {MISSING_REQUIRED_ATTRIBUTES_ERROR_ID} from '@constants/channel_attributes';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {requiredChannelAttributeMessages, useRequiredChannelAttributeValues} from '@hooks/required_channel_attribute_values';
import {usePreventDoubleTap} from '@hooks/utils';
import {getServerError, isErrorWithMessage, isServerError} from '@utils/errors';
import {logError} from '@utils/log';
import {makeStyleSheetFromTheme} from '@utils/theme';
import {displayUsername} from '@utils/user';

import {ChannelNameInput} from '../channel_name_input';
import MessageBox from '../message_box/message_box';
import {TeamSelector} from '../team_selector';

import {NoCommonTeamForm} from './no_common_teams_form';

import type {RequiredAttributesToAsk} from '@utils/channel_attributes';

const getStyleFromTheme = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        container: {
            paddingVertical: 24,
            paddingHorizontal: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 24,
        },
        errorMessage: {
            color: theme.dndIndicator,
        },
        loadingContainerStyle: {
            padding: 0,
            top: -2,
        },
    };
});

type Props = {
    channelId: string;
    commonTeams: Team[];
    profiles: UserProfile[];
    locale?: string;
    teammateNameDisplay?: string;
    requiredToAsk: RequiredAttributesToAsk;
}

export const ConvertGMToChannelForm = ({
    channelId,
    commonTeams,
    profiles,
    locale,
    teammateNameDisplay,
    requiredToAsk,
}: Props) => {
    const theme = useTheme();
    const styles = getStyleFromTheme(theme);
    const serverUrl = useServerUrl();
    const {formatList, formatMessage} = useIntl();

    const [selectedTeam, setSelectedTeam] = useState<Team>(commonTeams[0]);
    const [newChannelName, setNewChannelName] = useState<string>('');
    const [errorMessage, setErrorMessage] = useState<string>('');
    const [channelNameErrorMessage, setChannelNameErrorMessage] = useState<string>('');
    const [conversionInProgress, setConversionInProgress] = useState(false);

    // Fields aren't team-specific, so changing the team keeps the picks.
    const {values, onChange, allSet, propertyValues} = useRequiredChannelAttributeValues(requiredToAsk.fields);

    const userDisplayNames = useMemo(() => profiles.map((profile) => displayUsername(profile, locale, teammateNameDisplay)), [profiles, teammateNameDisplay, locale]);
    const submitButtonEnabled = !conversionInProgress && selectedTeam && newChannelName.trim() && allSet && !requiredToAsk.blocked;

    const handleOnPress = usePreventDoubleTap(useCallback(async () => {
        if (!submitButtonEnabled) {
            return;
        }

        setConversionInProgress(true);
        setErrorMessage('');
        setChannelNameErrorMessage('');

        const {updatedChannel, error} = await convertGroupMessageToPrivateChannel(serverUrl, channelId, selectedTeam.id, newChannelName, propertyValues);
        if (error) {
            if (isServerError(error) && error.server_error_id === ServerErrors.DUPLICATE_CHANNEL_NAME && isErrorWithMessage(error)) {
                setChannelNameErrorMessage(error.message);
            } else if (getServerError(error) === MISSING_REQUIRED_ATTRIBUTES_ERROR_ID) {
                // The local field list was stale; refetch it so the form asks for what the server wants.
                setErrorMessage(formatMessage(requiredChannelAttributeMessages.missingRequired));
                refreshChannelAttributeData(serverUrl);
            } else if (isErrorWithMessage(error)) {
                setErrorMessage(error.message);
            } else {
                setErrorMessage(formatMessage({id: 'channel_info.convert_gm_to_channel.conversion_error', defaultMessage: 'Something went wrong. Failed to convert Group Message to Private Channel.'}));
            }

            setConversionInProgress(false);
            return;
        }

        if (!updatedChannel) {
            logError('No updated channel received from server when converting GM to private channel');
            setErrorMessage(formatMessage({id: 'channel_info.convert_gm_to_channel.conversion_error', defaultMessage: 'Something went wrong. Failed to convert Group Message to Private Channel.'}));
            setConversionInProgress(false);
            return;
        }

        switchToChannelById(serverUrl, updatedChannel.id, selectedTeam.id);
        setConversionInProgress(false);
    }, [submitButtonEnabled, serverUrl, channelId, selectedTeam.id, newChannelName, propertyValues, formatMessage]));

    if (commonTeams.length === 0) {
        return (
            <NoCommonTeamForm containerStyles={styles.container}/>
        );
    }

    const messageBoxHeader = formatMessage({
        id: 'channel_info.convert_gm_to_channel.warning.header',
        defaultMessage: 'Conversation history will be visible to any channel members',
    });

    const textConvert = formatMessage({
        id: 'channel_info.convert_gm_to_channel.button_text',
        defaultMessage: 'Convert to Private Channel',
    });

    const textConverting = formatMessage({
        id: 'channel_info.convert_gm_to_channel.button_text_converting',
        defaultMessage: 'Converting...',
    });

    const confirmButtonText = conversionInProgress ? textConverting : textConvert;
    const defaultUserDisplayNames = formatMessage({id: 'channel_info.convert_gm_to_channel.warning.body.yourself', defaultMessage: 'yourself'});
    const memberNames = profiles.length > 0 ? formatList(userDisplayNames) : defaultUserDisplayNames;
    const messageBoxBody = formatMessage({
        id: 'channel_info.convert_gm_to_channel.warning.bodyXXXX',
        defaultMessage: 'You are about to convert the Group Message with {memberNames} to a Channel. This cannot be undone.',
    }, {
        memberNames,
    });

    return (
        <ScrollView
            contentContainerStyle={styles.container}
            keyboardShouldPersistTaps='handled'
            testID='convert_gm_to_channel.screen'
        >
            <MessageBox
                header={messageBoxHeader}
                body={messageBoxBody}
            />
            {
                commonTeams.length > 1 &&
                <TeamSelector
                    commonTeams={commonTeams}
                    onSelectTeam={setSelectedTeam}
                    selectedTeamId={selectedTeam?.id}
                />
            }
            <ChannelNameInput
                onChange={setNewChannelName}
                error={channelNameErrorMessage}
            />
            {requiredToAsk.fields.length > 0 &&
                <ChannelAttributeForm
                    type={General.PRIVATE_CHANNEL}
                    fields={requiredToAsk.fields}
                    values={values}
                    onChange={onChange}
                />
            }
            {requiredToAsk.blocked &&
                <FormattedText
                    {...requiredChannelAttributeMessages.unsupportedRequired}
                    style={styles.errorMessage}
                    testID='convert_gm_to_channel.blocked_text'
                />
            }
            <Button
                onPress={handleOnPress}
                text={confirmButtonText}
                theme={theme}
                size='lg'
                disabled={!submitButtonEnabled}
                isDestructive={true}
                showLoader={conversionInProgress}
                testID='convert_gm_to_channel.convert.button'
            />
            {
                Boolean(errorMessage) &&
                <Text
                    style={styles.errorMessage}
                    testID='convert_gm_to_channel.error_text'
                >
                    {errorMessage}
                </Text>
            }
        </ScrollView>
    );
};
