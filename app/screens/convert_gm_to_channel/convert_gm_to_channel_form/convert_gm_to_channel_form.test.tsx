// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, waitFor} from '@testing-library/react-native';
import React, {type ComponentProps, type ReactElement} from 'react';

import {convertGroupMessageToPrivateChannel, switchToChannelById} from '@actions/remote/channel';
import {refreshChannelAttributeData} from '@actions/remote/classification';
import {ServerErrors} from '@constants';
import {MISSING_REQUIRED_ATTRIBUTES_ERROR_ID} from '@constants/channel_attributes';
import {bottomSheet} from '@screens/navigation';
import CallbackStore from '@store/callback_store';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';
import {EMPTY_TO_ASK, type ChannelAttributeField, type RequiredAttributesToAsk} from '@utils/channel_attributes';

import {ConvertGMToChannelForm} from './convert_gm_to_channel_form';

import type ChannelAttributeEditor from '@components/channel_attribute_editor';
import type {Database} from '@nozbe/watermelondb';

jest.mock('@screens/navigation', () => ({
    bottomSheet: jest.fn(),
    dismissBottomSheet: jest.fn().mockResolvedValue(undefined),
    navigateToChannelInfoScreen: jest.fn(),
}));

jest.mock('@actions/remote/channel', () => ({
    convertGroupMessageToPrivateChannel: jest.fn(),
    switchToChannelById: jest.fn(),
}));

jest.mock('@actions/remote/classification', () => ({
    refreshChannelAttributeData: jest.fn().mockResolvedValue({}),
}));

const mockedBottomSheet = jest.mocked(bottomSheet);

// The sheet renders in its own route, so tests read its props and call onSubmit directly.
const sheetProps = () => (mockedBottomSheet.mock.calls[mockedBottomSheet.mock.calls.length - 1][0]() as ReactElement<ComponentProps<typeof ChannelAttributeEditor>>).props;

const MISSING_REQUIRED_TEXT = 'This channel is missing a required attribute. Check the channel attributes and try again.';
const UNSUPPORTED_TEXT = 'A required channel attribute can\'t be set from this device yet. Use a computer to finish this change.';

const NAME_INPUT = 'gonvert_gm_to_channel.channel_display_name.input';
const CONVERT_BUTTON = 'convert_gm_to_channel.convert.button';

describe('ConvertGMToChannelForm', () => {
    const serverUrl = 'https://example.com';
    const channelId = 'gm-channel-1';
    const team = TestHelper.fakeTeam({id: 'team-1'});
    let database: Database;

    const requiredField = {
        id: 'field-1',
        name: 'sensitivity',
        type: 'select',
        attrs: {required: true, options: [{id: 'opt-1', name: 'HIGH'}]},
        permissionValues: 'admin',
    } as ChannelAttributeField;

    const toAsk = (overrides: Partial<RequiredAttributesToAsk> = {}): RequiredAttributesToAsk => ({
        fields: [requiredField],
        blocked: false,
        flagged: false,
        ...overrides,
    });

    function getBaseProps(overrides: Partial<ComponentProps<typeof ConvertGMToChannelForm>> = {}): ComponentProps<typeof ConvertGMToChannelForm> {
        return {
            channelId,
            commonTeams: [team],
            profiles: [],
            requiredToAsk: toAsk(),
            ...overrides,
        };
    }

    const renderForm = (overrides: Partial<ComponentProps<typeof ConvertGMToChannelForm>> = {}) => renderWithEverything(
        <ConvertGMToChannelForm {...getBaseProps(overrides)}/>,
        {database, serverUrl},
    );

    const typeName = (getByTestId: ReturnType<typeof renderWithEverything>['getByTestId']) => {
        fireEvent.changeText(getByTestId(NAME_INPUT), 'New Channel');
    };

    const pickOption = async (getByTestId: ReturnType<typeof renderWithEverything>['getByTestId']) => {
        fireEvent.press(getByTestId('channel_attribute_form.sensitivity.edit'));
        await act(async () => {
            await sheetProps().onSubmit('field-1', 'opt-1');
        });
    };

    const pressConvert = async (getByTestId: ReturnType<typeof renderWithEverything>['getByTestId']) => {
        await act(async () => {
            fireEvent.press(getByTestId(CONVERT_BUTTON));
        });
    };

    beforeEach(async () => {
        const server = await TestHelper.setupServerDatabase(serverUrl);
        database = server.database;
        jest.clearAllMocks();
    });

    afterEach(async () => {
        await TestHelper.tearDown(serverUrl);
    });

    it('should show no attribute section and enable the button once a name is typed when nothing is asked', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).mockResolvedValue({updatedChannel: TestHelper.fakeChannel({id: channelId})});
        const {getByTestId, queryByTestId} = renderForm({requiredToAsk: EMPTY_TO_ASK});

        expect(queryByTestId('channel_attribute_form')).toBeNull();
        expect(getByTestId(CONVERT_BUTTON)).toBeDisabled();

        typeName(getByTestId);

        expect(getByTestId(CONVERT_BUTTON)).not.toBeDisabled();

        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(switchToChannelById).toHaveBeenCalledWith(serverUrl, channelId, team.id);
        });
        expect(convertGroupMessageToPrivateChannel).toHaveBeenCalledWith(serverUrl, channelId, team.id, 'New Channel', []);
    });

    it('should show the required field and keep the button disabled until a value is picked', async () => {
        const {getByTestId} = renderForm();

        typeName(getByTestId);

        expect(getByTestId('channel_attribute_form.sensitivity.not_set')).toBeTruthy();
        expect(getByTestId(CONVERT_BUTTON)).toBeDisabled();

        await pickOption(getByTestId);

        expect(getByTestId(CONVERT_BUTTON)).not.toBeDisabled();
    });

    it('should pass the picked values to the conversion', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).mockResolvedValue({updatedChannel: TestHelper.fakeChannel({id: channelId})});
        const {getByTestId} = renderForm();

        typeName(getByTestId);
        await pickOption(getByTestId);
        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(switchToChannelById).toHaveBeenCalledTimes(1);
        });
        expect(convertGroupMessageToPrivateChannel).toHaveBeenCalledWith(serverUrl, channelId, team.id, 'New Channel', [{field_id: 'field-1', value: 'opt-1'}]);
    });

    it('should show a legible message and refresh the fields when the server reports a missing required attribute', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400, message: 'raw server text'}});
        const {getByTestId} = renderForm();

        typeName(getByTestId);
        await pickOption(getByTestId);
        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(getByTestId('convert_gm_to_channel.error_text')).toHaveTextContent(MISSING_REQUIRED_TEXT);
        });
        expect(refreshChannelAttributeData).toHaveBeenCalledWith(serverUrl);
        expect(switchToChannelById).not.toHaveBeenCalled();
        expect(getByTestId(CONVERT_BUTTON)).not.toBeDisabled();
    });

    it('should show the unsupported text and keep the button disabled when a field is blocked', () => {
        const {getByTestId} = renderForm({requiredToAsk: toAsk({fields: [], blocked: true})});

        typeName(getByTestId);

        expect(getByTestId('convert_gm_to_channel.blocked_text')).toHaveTextContent(UNSUPPORTED_TEXT);
        expect(getByTestId(CONVERT_BUTTON)).toBeDisabled();
    });

    it('should show any other error, keep the picks and enable the button again', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).mockResolvedValue({error: new Error('Network request failed')});
        const {getByTestId} = renderForm();

        typeName(getByTestId);
        await pickOption(getByTestId);
        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(getByTestId('convert_gm_to_channel.error_text')).toHaveTextContent('Network request failed');
        });
        expect(refreshChannelAttributeData).not.toHaveBeenCalled();
        expect(getByTestId('channel_attribute_form.sensitivity.chip')).toBeTruthy();
        expect(getByTestId(CONVERT_BUTTON)).not.toBeDisabled();
    });

    it('should show a duplicate name error on the name input', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).mockResolvedValue({error: {server_error_id: ServerErrors.DUPLICATE_CHANNEL_NAME, status_code: 400, message: 'A channel with that name already exists'}});
        const {getByTestId, queryByTestId} = renderForm();

        typeName(getByTestId);
        await pickOption(getByTestId);
        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(getByTestId(`${NAME_INPUT}.error`)).toHaveTextContent('A channel with that name already exists');
        });
        expect(queryByTestId('convert_gm_to_channel.error_text')).toBeNull();
        expect(refreshChannelAttributeData).not.toHaveBeenCalled();
    });

    it('should clear the previous error when converting again', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).
            mockResolvedValueOnce({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400, message: 'raw server text'}}).
            mockResolvedValueOnce({error: {server_error_id: ServerErrors.DUPLICATE_CHANNEL_NAME, status_code: 400, message: 'A channel with that name already exists'}});
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
        const {getByTestId, queryByTestId} = renderForm();

        typeName(getByTestId);
        await pickOption(getByTestId);
        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(getByTestId('convert_gm_to_channel.error_text')).toHaveTextContent(MISSING_REQUIRED_TEXT);
        });

        // Past the double-tap guard.
        now.mockReturnValue(60000);
        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(getByTestId(`${NAME_INPUT}.error`)).toHaveTextContent('A channel with that name already exists');
        });
        expect(queryByTestId('convert_gm_to_channel.error_text')).toBeNull();
        now.mockRestore();
    });

    it('should keep the picked values when the team changes', async () => {
        jest.mocked(convertGroupMessageToPrivateChannel).mockResolvedValue({updatedChannel: TestHelper.fakeChannel({id: channelId})});
        const otherTeam = TestHelper.fakeTeam({id: 'team-2'});
        const {getByTestId, getByText} = renderForm({commonTeams: [team, otherTeam]});

        typeName(getByTestId);
        await pickOption(getByTestId);

        await act(async () => {
            fireEvent.press(getByText('Team'));
        });
        const selectTeam = CallbackStore.getCallback<(teamId: string) => void>();
        expect(selectTeam).toBeDefined();
        act(() => {
            selectTeam?.(otherTeam.id);
        });

        expect(getByTestId('channel_attribute_form.sensitivity.chip')).toBeTruthy();

        await pressConvert(getByTestId);

        await waitFor(() => {
            expect(switchToChannelById).toHaveBeenCalledWith(serverUrl, channelId, otherTeam.id);
        });
        expect(convertGroupMessageToPrivateChannel).toHaveBeenCalledWith(serverUrl, channelId, otherTeam.id, 'New Channel', [{field_id: 'field-1', value: 'opt-1'}]);
    });
});
