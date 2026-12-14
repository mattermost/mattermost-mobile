// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent} from '@testing-library/react-native';
import React, {type ComponentProps} from 'react';
import {Alert, type AlertButton} from 'react-native';

import {archiveChannel, unarchiveChannel} from '@actions/remote/channel';
import {refreshChannelAttributeData} from '@actions/remote/classification';
import {General, Screens} from '@constants';
import {MISSING_REQUIRED_ATTRIBUTES_ERROR_ID} from '@constants/channel_attributes';
import {navigateToChannelInfoScreen} from '@screens/navigation';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import Archive from './archive';

import type {Database} from '@nozbe/watermelondb';
import type {ChannelAttributeField, RequiredAttributesToAsk} from '@utils/channel_attributes';

jest.mock('@screens/navigation', () => ({
    navigateBack: jest.fn().mockResolvedValue(undefined),
    navigateToRoot: jest.fn(),
    navigateToChannelInfoScreen: jest.fn(),
}));

jest.mock('@actions/remote/channel', () => ({
    archiveChannel: jest.fn(),
    unarchiveChannel: jest.fn(),
}));

jest.mock('@actions/remote/classification', () => ({
    refreshChannelAttributeData: jest.fn().mockResolvedValue({}),
}));

jest.mock('@hooks/utils', () => ({
    usePreventDoubleTap: (fn: () => void) => fn,
}));

const UNARCHIVE_TEXT = 'Are you sure you want to unarchive the public channel Test Channel?';
const FLAGGED_NOTICE = 'You can\'t set some required attributes on this channel. Channel admins who can set them will be notified after you unarchive it.';
const UNSUPPORTED_TEXT = 'A required channel attribute can\'t be set from this device yet. Use a computer to finish this change.';
const MISSING_REQUIRED_TEXT = 'This channel is missing a required attribute. Check the channel attributes and try again.';

describe('Archive', () => {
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

    const toAsk = (overrides: Partial<RequiredAttributesToAsk> = {}): RequiredAttributesToAsk => ({
        fields: [],
        blocked: false,
        flagged: false,
        ...overrides,
    });

    function getBaseProps(overrides: Partial<ComponentProps<typeof Archive>> = {}): ComponentProps<typeof Archive> {
        return {
            canArchive: false,
            canUnarchive: true,
            canViewArchivedChannels: true,
            channelId,
            displayName: 'Test Channel',
            requiredToAsk: toAsk(),
            type: General.OPEN_CHANNEL,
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

    it('should confirm with the usual alert and unarchive without values when nothing needs asking', async () => {
        jest.mocked(unarchiveChannel).mockResolvedValue({});
        const {getByTestId} = renderWithEverything(<Archive {...getBaseProps()}/>, {database, serverUrl});

        fireEvent.press(getByTestId('channel_settings.unarchive_channel.option'));

        expect(Alert.alert).toHaveBeenCalledWith('Unarchive Public Channel', UNARCHIVE_TEXT, expect.any(Array));
        await pressYes();

        expect(unarchiveChannel).toHaveBeenCalledWith(serverUrl, channelId);
        expect(navigateToChannelInfoScreen).not.toHaveBeenCalled();
    });

    it('should add the notice to the alert when a missing value cannot be set by this person', () => {
        const {getByTestId} = renderWithEverything(
            <Archive {...getBaseProps({requiredToAsk: toAsk({flagged: true})})}/>,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel_settings.unarchive_channel.option'));

        expect(Alert.alert).toHaveBeenCalledWith('Unarchive Public Channel', `${UNARCHIVE_TEXT}\n\n${FLAGGED_NOTICE}`, expect.any(Array));
    });

    it('should open the required attributes screen when fields need asking', () => {
        const {getByTestId} = renderWithEverything(
            <Archive {...getBaseProps({requiredToAsk: toAsk({fields: [requiredField]})})}/>,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel_settings.unarchive_channel.option'));

        expect(navigateToChannelInfoScreen).toHaveBeenCalledWith(Screens.CHANNEL_REQUIRED_ATTRIBUTES, {channelId, action: 'unarchive'});
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('should show the unsupported alert when a required field cannot be set from mobile', () => {
        const {getByTestId} = renderWithEverything(
            <Archive {...getBaseProps({requiredToAsk: toAsk({fields: [requiredField], blocked: true})})}/>,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel_settings.unarchive_channel.option'));

        expect(Alert.alert).toHaveBeenCalledWith('', UNSUPPORTED_TEXT);
        expect(navigateToChannelInfoScreen).not.toHaveBeenCalled();
        expect(unarchiveChannel).not.toHaveBeenCalled();
    });

    it('should show a legible alert and refresh the attribute data when the server reports a missing required attribute', async () => {
        jest.mocked(unarchiveChannel).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400}});
        const {getByTestId} = renderWithEverything(<Archive {...getBaseProps()}/>, {database, serverUrl});

        fireEvent.press(getByTestId('channel_settings.unarchive_channel.option'));
        await pressYes();

        expect(Alert.alert).toHaveBeenLastCalledWith('', MISSING_REQUIRED_TEXT);
        expect(refreshChannelAttributeData).toHaveBeenCalledWith(serverUrl, channelId);
    });

    it('should show the failure alert when refreshing the attribute data fails after a missing required attribute', async () => {
        jest.mocked(unarchiveChannel).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400}});
        jest.mocked(refreshChannelAttributeData).mockResolvedValueOnce({error: new Error('Network request failed')});
        const {getByTestId} = renderWithEverything(<Archive {...getBaseProps()}/>, {database, serverUrl});

        fireEvent.press(getByTestId('channel_settings.unarchive_channel.option'));
        await pressYes();

        expect(Alert.alert).toHaveBeenLastCalledWith('', 'An error occurred trying to unarchive the channel Test Channel', undefined);
    });

    it('should archive with the usual alert whatever the required attributes say', async () => {
        jest.mocked(archiveChannel).mockResolvedValue({});
        const {getByTestId} = renderWithEverything(
            <Archive
                {...getBaseProps({
                    canArchive: true,
                    canUnarchive: false,
                    requiredToAsk: toAsk({fields: [requiredField], blocked: true, flagged: true}),
                })}
            />,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel_settings.archive_channel.option'));

        expect(Alert.alert).toHaveBeenCalledWith('Archive Public Channel', expect.not.stringContaining(FLAGGED_NOTICE), expect.any(Array));
        await pressYes();

        expect(archiveChannel).toHaveBeenCalledWith(serverUrl, channelId);
        expect(navigateToChannelInfoScreen).not.toHaveBeenCalled();
    });
});
