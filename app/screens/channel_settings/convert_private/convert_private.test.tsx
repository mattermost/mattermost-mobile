// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent} from '@testing-library/react-native';
import React, {type ComponentProps} from 'react';
import {Alert, type AlertButton} from 'react-native';

import {convertChannelToPrivate} from '@actions/remote/channel';
import {refreshChannelAttributeData} from '@actions/remote/classification';
import {Screens} from '@constants';
import {MISSING_REQUIRED_ATTRIBUTES_ERROR_ID} from '@constants/channel_attributes';
import {navigateToChannelInfoScreen} from '@screens/navigation';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import ConvertPrivate from './convert_private';

import type {Database} from '@nozbe/watermelondb';
import type {ChannelAttributeField} from '@utils/channel_attributes';

jest.mock('@screens/navigation', () => ({
    navigateToChannelInfoScreen: jest.fn(),
}));

jest.mock('@actions/remote/channel', () => ({
    convertChannelToPrivate: jest.fn(),
}));

jest.mock('@actions/remote/classification', () => ({
    refreshChannelAttributeData: jest.fn().mockResolvedValue({}),
}));

jest.mock('@utils/tap', () => ({
    preventDoubleTap: (fn: () => void) => fn,
}));

const UNSUPPORTED_TEXT = 'A required channel attribute can\'t be set from this device yet. Use a computer to finish this change.';
const MISSING_REQUIRED_TEXT = 'This channel is missing a required attribute. Check the channel attributes and try again.';

describe('ConvertPrivate', () => {
    const serverUrl = 'https://example.com';
    const channelId = 'channel1';
    let database: Database;

    const requiredField = {
        id: 'field-1',
        name: 'sensitivity',
        type: 'select',
        attrs: {required: true, options: [{id: 'opt-1', name: 'HIGH'}]},
        permissionValues: 'admin',
    } as ChannelAttributeField;

    function getBaseProps(overrides: Partial<ComponentProps<typeof ConvertPrivate>> = {}): ComponentProps<typeof ConvertPrivate> {
        return {
            canConvert: true,
            channelId,
            displayName: 'Test Channel',
            requiredToAsk: {fields: [], blocked: false, flagged: false},
            ...overrides,
        };
    }

    const pressYes = async () => {
        const buttons = jest.mocked(Alert.alert).mock.calls[0][2] as AlertButton[];
        await act(async () => {
            await buttons[1].onPress?.();
        });
    };

    beforeEach(async () => {
        const server = await TestHelper.setupServerDatabase(serverUrl);
        database = server.database;
        jest.clearAllMocks();
        jest.spyOn(Alert, 'alert');
    });

    afterEach(async () => {
        await TestHelper.tearDown(serverUrl);
    });

    it('should confirm with the usual alert and convert without values when nothing needs asking', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({});
        const {getByTestId} = renderWithEverything(<ConvertPrivate {...getBaseProps()}/>, {database, serverUrl});

        fireEvent.press(getByTestId('channel_settings.convert_private.option'));

        expect(Alert.alert).toHaveBeenCalledWith('Convert Test Channel to a private channel?', expect.any(String), expect.any(Array));
        await pressYes();

        expect(convertChannelToPrivate).toHaveBeenCalledWith(serverUrl, channelId);
        expect(navigateToChannelInfoScreen).not.toHaveBeenCalled();
    });

    it('should open the required attributes screen instead of the alert when fields need asking', () => {
        const {getByTestId} = renderWithEverything(
            <ConvertPrivate {...getBaseProps({requiredToAsk: {fields: [requiredField], blocked: false, flagged: false}})}/>,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel_settings.convert_private.option'));

        expect(navigateToChannelInfoScreen).toHaveBeenCalledWith(Screens.CHANNEL_REQUIRED_ATTRIBUTES, {channelId, action: 'convert_private'});
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('should show the unsupported alert when a required field cannot be set from mobile', () => {
        const {getByTestId} = renderWithEverything(
            <ConvertPrivate {...getBaseProps({requiredToAsk: {fields: [requiredField], blocked: true, flagged: false}})}/>,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel_settings.convert_private.option'));

        expect(Alert.alert).toHaveBeenCalledWith('', UNSUPPORTED_TEXT);
        expect(navigateToChannelInfoScreen).not.toHaveBeenCalled();
        expect(convertChannelToPrivate).not.toHaveBeenCalled();
    });

    it('should show a legible alert and refresh the attribute data when the server reports a missing required attribute', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400}});
        const {getByTestId} = renderWithEverything(<ConvertPrivate {...getBaseProps()}/>, {database, serverUrl});

        fireEvent.press(getByTestId('channel_settings.convert_private.option'));
        await pressYes();

        expect(Alert.alert).toHaveBeenLastCalledWith('', MISSING_REQUIRED_TEXT);
        expect(refreshChannelAttributeData).toHaveBeenCalledWith(serverUrl, channelId);
    });

    it('should show the failure alert when refreshing the attribute data fails after a missing required attribute', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400}});
        jest.mocked(refreshChannelAttributeData).mockResolvedValueOnce({error: new Error('Network request failed')});
        const {getByTestId} = renderWithEverything(<ConvertPrivate {...getBaseProps()}/>, {database, serverUrl});

        fireEvent.press(getByTestId('channel_settings.convert_private.option'));
        await pressYes();

        expect(Alert.alert).toHaveBeenLastCalledWith('', 'We were unable to convert Test Channel to a private channel.', undefined);
    });

    it('should render nothing when the channel cannot be converted', () => {
        const {queryByTestId} = renderWithEverything(<ConvertPrivate {...getBaseProps({canConvert: false})}/>, {database, serverUrl});

        expect(queryByTestId('channel_settings.convert_private.option')).toBeNull();
    });
});
