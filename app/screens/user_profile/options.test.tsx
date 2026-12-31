// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, waitFor} from '@testing-library/react-native';
import React, {type ComponentProps, type ReactElement} from 'react';

import {createDirectChannel} from '@actions/remote/channel';
import {getDmGmStartDenial} from '@actions/remote/dm_gm_access';
import {joinCallAndOpenCallScreen} from '@calls/actions/calls';
import {isPhoneDialingAvailable} from '@calls/state';
import {useServerUrl} from '@context/server';
import {bottomSheet} from '@screens/navigation';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';
import {StartDenial} from '@utils/dm_gm_start';

import UserProfileOptions, {getSendMessageAvailability, SendMessageAvailability} from './options';

jest.mock('@actions/remote/channel');
jest.mock('@actions/remote/dm_gm_access');
jest.mock('@calls/actions/calls');
jest.mock('@calls/alerts');
jest.mock('@calls/state');
jest.mock('@context/server');
jest.mock('@screens/navigation');

const serverUrl = 'server1';
jest.mocked(useServerUrl).mockReturnValue(serverUrl);

describe('UserProfileOptions', () => {
    const baseProps: ComponentProps<typeof UserProfileOptions> = {
        sendMessage: SendMessageAvailability.Enabled,
        type: 'all',
        userId: 'user-2',
        username: 'leonard',
        phones: [{label: 'Mobile', number: '+15551234567'}],
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(isPhoneDialingAvailable).mockReturnValue(true);
        jest.mocked(createDirectChannel).mockResolvedValue({data: {id: 'dm-channel'} as Channel});
        jest.mocked(getDmGmStartDenial).mockResolvedValue(undefined);
    });

    it('should start a Mattermost call in the DM from the profile\'s call options', async () => {
        const {getByTestId} = renderWithIntlAndTheme(<UserProfileOptions {...baseProps}/>);

        fireEvent.press(getByTestId('user_profile_options.call.option'));
        await waitFor(() => expect(bottomSheet).toHaveBeenCalled());

        const sheet = render(jest.mocked(bottomSheet).mock.calls[0][0]() as ReactElement);
        fireEvent.press(sheet.getByTestId('user_call_options.start_call'));

        await waitFor(() => {
            expect(joinCallAndOpenCallScreen).toHaveBeenCalledWith(expect.anything(), serverUrl, 'dm-channel');
        });
    });

    it('should hide the call option when the user has no phone numbers', () => {
        const {queryByTestId} = renderWithIntlAndTheme(
            <UserProfileOptions
                {...baseProps}
                phones={[]}
            />,
        );

        expect(queryByTestId('user_profile_options.call.option')).toBeNull();
    });

    it('should disable Send a message, explain why and leave the DM call out when a DM can\'t be started', async () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <UserProfileOptions
                {...baseProps}
                sendMessage={SendMessageAvailability.Disabled}
            />,
        );

        expect(getByTestId('user_profile_options.send_message.option')).toBeDisabled();
        expect(getByTestId('user_profile_options.send_message.start_denied')).toHaveTextContent("You can't start new direct messages");

        fireEvent.press(getByTestId('user_profile_options.call.option'));
        await waitFor(() => expect(bottomSheet).toHaveBeenCalled());
        const sheet = render(jest.mocked(bottomSheet).mock.calls[0][0]() as ReactElement);
        expect(sheet.queryByTestId('user_call_options.start_call')).toBeNull();
        expect(sheet.getByTestId('user_call_options.phone.+15551234567')).toBeTruthy();
    });

    it('should explain that a conversation with this person can\'t be started when a rule about them refuses it', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <UserProfileOptions
                {...baseProps}
                sendMessage={SendMessageAvailability.DisabledForUser}
            />,
        );

        expect(getByTestId('user_profile_options.send_message.option')).toBeDisabled();
        expect(getByTestId('user_profile_options.send_message.start_denied')).toHaveTextContent("You can't start a conversation with this person.");
    });

    it('should hide Send a message when direct and group messages can\'t be read', () => {
        const {queryByTestId, getByTestId} = renderWithIntlAndTheme(
            <UserProfileOptions
                {...baseProps}
                sendMessage={SendMessageAvailability.Hidden}
            />,
        );

        expect(queryByTestId('user_profile_options.send_message.option')).toBeNull();
        expect(getByTestId('user_profile_options.mention.option')).toBeTruthy();
    });

    it('should not start the DM when the start is refused on press', async () => {
        jest.mocked(getDmGmStartDenial).mockResolvedValue(StartDenial.Recipient);
        const {getByTestId} = renderWithIntlAndTheme(<UserProfileOptions {...baseProps}/>);

        fireEvent.press(getByTestId('user_profile_options.send_message.option'));

        await waitFor(() => expect(getDmGmStartDenial).toHaveBeenCalledWith(serverUrl, ['user-2']));
        expect(createDirectChannel).not.toHaveBeenCalled();
    });
});

describe('getSendMessageAvailability', () => {
    it.each([
        [undefined, SendMessageAvailability.Enabled],
        [StartDenial.Everywhere, SendMessageAvailability.Disabled],
        [StartDenial.Recipient, SendMessageAvailability.DisabledForUser],
        [StartDenial.ReadEverywhere, SendMessageAvailability.Hidden],
    ])('should map %s to %s', (denial, expected) => {
        expect(getSendMessageAvailability(denial)).toBe(expected);
    });
});
