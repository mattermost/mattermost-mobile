// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback} from 'react';
import {useIntl} from 'react-intl';
import {DeviceEventEmitter, StyleSheet, View} from 'react-native';

import {createDirectChannel, switchToChannelById} from '@actions/remote/channel';
import {getDmGmStartDenial} from '@actions/remote/dm_gm_access';
import {joinCallAndOpenCallScreen} from '@calls/actions/calls';
import {showUserCallOptions} from '@calls/components/user_call_options';
import {isPhoneDialingAvailable} from '@calls/state';
import Button from '@components/button';
import FormattedText from '@components/formatted_text';
import OptionBox, {OPTIONS_HEIGHT} from '@components/option_box';
import {Events} from '@constants';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {dismissBottomSheet} from '@screens/navigation';
import {alertDmGmCreateDenial, alertStartDenial, StartDenial, startDeniedMessages} from '@utils/dm_gm_start';
import {getFullErrorMessage} from '@utils/errors';
import {logError} from '@utils/log';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import type {DialablePhone} from '@calls/types/calls';
import type {AvailableScreens} from '@typings/screens/navigation';

export type OptionsType = 'all' | 'message';

// Whether messaging the user is offered: as usual, disabled because no new conversation can be started,
// disabled because a rule about this person refuses one, or not at all because direct and group
// messages can't be read.
export const SendMessageAvailability = {
    Enabled: 'enabled',
    Disabled: 'disabled',
    DisabledForUser: 'disabled_for_user',
    Hidden: 'hidden',
} as const;
// eslint-disable-next-line @typescript-eslint/no-redeclare -- TypeScript supports same-name type/value pairs as enum alternative
export type SendMessageAvailability = typeof SendMessageAvailability[keyof typeof SendMessageAvailability];

// The height the reason under a disabled Send message adds to the options.
export const START_DENIED_CAPTION_HEIGHT = 24;

export function getSendMessageAvailability(denial?: StartDenial): SendMessageAvailability {
    if (!denial) {
        return SendMessageAvailability.Enabled;
    }
    switch (denial) {
        case StartDenial.ReadEverywhere:
            return SendMessageAvailability.Hidden;
        case StartDenial.Recipient:
            return SendMessageAvailability.DisabledForUser;
        default:
            return SendMessageAvailability.Disabled;
    }
}

export const isSendMessageDisabled = (sendMessage: SendMessageAvailability) => {
    return sendMessage === SendMessageAvailability.Disabled || sendMessage === SendMessageAvailability.DisabledForUser;
};

type Props = {
    location?: AvailableScreens;
    sendMessage: SendMessageAvailability;
    type: OptionsType;
    userId: string;
    username: string;
    phones: DialablePhone[];
};

const getCaptionStyle = makeStyleSheetFromTheme((theme: Theme) => ({
    caption: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
        marginTop: 8,
        ...typography('Body', 75, 'Regular'),
    },

    // Under the row of options, which keeps its own margin below.
    captionUnderRow: {
        marginBottom: 20,
        marginTop: -12,
    },
}));

const styles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        height: OPTIONS_HEIGHT,
        marginBottom: 20,
        width: '100%',
    },
    divider: {
        marginRight: 8,
    },
    icon: {
        fontSize: 24,
        lineHeight: 22,
    },
    singleButton: {
        flexDirection: 'row',
        width: '100%',
    },
    singleContainer: {
        marginBottom: 20,
    },
});

const UserProfileOptions = ({location, sendMessage, type, userId, username, phones}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const serverUrl = useServerUrl();
    const captionStyle = getCaptionStyle(theme);

    const mentionUser = useCallback(async () => {
        await dismissBottomSheet();
        DeviceEventEmitter.emit(Events.SEND_TO_POST_DRAFT, {location, text: `@${username}`});
    }, [location, username]);

    // Opens the DM, or starts it when a policy allows. Checked again here as the option may have been
    // rendered before the answer arrived; the answer is cached.
    const openDirectChannel = useCallback(async () => {
        const denial = await getDmGmStartDenial(serverUrl, [userId]);
        if (denial) {
            alertStartDenial(intl, denial, 1);
            return undefined;
        }

        const {data, error} = await createDirectChannel(serverUrl, userId);
        if (error) {
            alertDmGmCreateDenial(serverUrl, intl, error, 1);
        }
        return {data, error};
    }, [intl, serverUrl, userId]);

    const openChannel = useCallback(async () => {
        await dismissBottomSheet();
        const result = await openDirectChannel();
        if (result?.data) {
            switchToChannelById(serverUrl, result.data.id);
        }
    }, [openDirectChannel, serverUrl]);

    const startCall = useCallback(async () => {
        const result = await openDirectChannel();
        if (result?.data) {
            joinCallAndOpenCallScreen(intl, serverUrl, result.data.id);
        } else if (result) {
            logError('error on UserProfileOptions.startCall', getFullErrorMessage(result.error));
        }
    }, [intl, openDirectChannel, serverUrl]);

    const openCallOptions = useCallback(async () => {
        await dismissBottomSheet();

        // A call takes place in the DM, so it is offered only when the DM is.
        const canStartCall = sendMessage === SendMessageAvailability.Enabled;
        showUserCallOptions(intl, serverUrl, userId, phones, canStartCall ? startCall : undefined);
    }, [intl, serverUrl, userId, phones, startCall, sendMessage]);

    const sendMessageDisabled = isSendMessageDisabled(sendMessage);
    const startDeniedCaption = sendMessage === SendMessageAvailability.DisabledForUser ? startDeniedMessages.person : startDeniedMessages.profile;
    const renderStartDeniedCaption = (underRow: boolean) => (sendMessageDisabled ? (
        <FormattedText
            {...startDeniedCaption}
            style={[captionStyle.caption, underRow && captionStyle.captionUnderRow]}
            testID='user_profile_options.send_message.start_denied'
        />
    ) : null);

    if (type === 'all') {
        return (
            <>
                <View style={styles.container}>
                    {sendMessage !== SendMessageAvailability.Hidden && (
                        <>
                            <OptionBox
                                disabled={sendMessageDisabled}
                                iconName='send'
                                onPress={openChannel}
                                testID='user_profile_options.send_message.option'
                                text={intl.formatMessage({id: 'channel_info.send_a_mesasge', defaultMessage: 'Send a message'})}
                            />
                            <View style={styles.divider}/>
                        </>
                    )}
                    <OptionBox
                        iconName='at'
                        onPress={mentionUser}
                        testID='user_profile_options.mention.option'
                        text={intl.formatMessage({id: 'channel_info.mention', defaultMessage: 'Mention'})}
                    />
                    {phones.length > 0 && isPhoneDialingAvailable(serverUrl) && (
                        <>
                            <View style={styles.divider}/>
                            <OptionBox
                                iconName='phone'
                                onPress={openCallOptions}
                                testID='user_profile_options.call.option'
                                text={intl.formatMessage({id: 'mobile.user_profile.call', defaultMessage: 'Call'})}
                            />
                        </>
                    )}
                </View>
                {renderStartDeniedCaption(true)}
            </>
        );
    }

    return (
        <View style={styles.singleContainer}>
            <Button
                disabled={sendMessageDisabled}
                onPress={openChannel}
                testID='user_profile_options.send_message.option'
                size='lg'
                emphasis='tertiary'
                theme={theme}
                text={intl.formatMessage({id: 'channel_info.send_mesasge', defaultMessage: 'Send message'})}
                iconName='send'
            />
            {renderStartDeniedCaption(false)}
        </View>
    );
};

export default UserProfileOptions;
