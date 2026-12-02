// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, waitFor} from '@testing-library/react-native';
import React, {type ComponentProps, type ReactElement} from 'react';
import {Alert} from 'react-native';

import {convertChannelToPrivate, unarchiveChannel} from '@actions/remote/channel';
import {refreshChannelAttributeData} from '@actions/remote/classification';
import {MISSING_REQUIRED_ATTRIBUTES_ERROR_ID} from '@constants/channel_attributes';
import {bottomSheet, navigateBack} from '@screens/navigation';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import ChannelRequiredAttributes, {ChannelRequiredAttributesAction} from './channel_required_attributes';

import type ChannelAttributeEditor from '@components/channel_attribute_editor';
import type {Database} from '@nozbe/watermelondb';
import type {ChannelAttributeField, RequiredAttributesToAsk} from '@utils/channel_attributes';

jest.mock('@screens/navigation', () => ({
    navigateBack: jest.fn().mockResolvedValue(undefined),
    bottomSheet: jest.fn(),
    dismissBottomSheet: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@hooks/android_back_handler', () => ({
    __esModule: true,
    default: jest.fn(),
}));

jest.mock('@actions/remote/channel', () => ({
    convertChannelToPrivate: jest.fn(),
    unarchiveChannel: jest.fn(),
}));

jest.mock('@actions/remote/classification', () => ({
    fetchChannelAttributeValues: jest.fn().mockResolvedValue({}),
    refreshChannelAttributeData: jest.fn().mockResolvedValue({}),
}));

const mockedBottomSheet = jest.mocked(bottomSheet);

// The sheet renders in its own route, so tests read its props and call onSubmit directly.
const sheetProps = () => (mockedBottomSheet.mock.calls[mockedBottomSheet.mock.calls.length - 1][0]() as ReactElement<ComponentProps<typeof ChannelAttributeEditor>>).props;

const MISSING_REQUIRED_TEXT = 'This channel is missing a required attribute. Check the channel attributes and try again.';

describe('ChannelRequiredAttributes', () => {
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
        fields: [requiredField],
        blocked: false,
        flagged: false,
        ...overrides,
    });

    function getBaseProps(overrides: Partial<ComponentProps<typeof ChannelRequiredAttributes>> = {}): ComponentProps<typeof ChannelRequiredAttributes> {
        return {
            action: ChannelRequiredAttributesAction.CONVERT_PRIVATE,
            channel: TestHelper.fakeChannelModel({id: channelId, displayName: 'Test Channel', type: 'O'}),
            channelId,
            requiredToAsk: toAsk(),
            ...overrides,
        };
    }

    const pickOption = async (getByTestId: ReturnType<typeof renderWithEverything>['getByTestId']) => {
        fireEvent.press(getByTestId('channel_attribute_form.sensitivity.edit'));
        await act(async () => {
            await sheetProps().onSubmit('field-1', 'opt-1');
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

    it('should show the row and keep the button disabled until a value is picked', async () => {
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );

        expect(getByTestId('channel_attribute_form.sensitivity.not_set')).toBeTruthy();
        expect(getByTestId('channel_required_attributes.confirm.button')).toBeDisabled();

        await pickOption(getByTestId);

        expect(getByTestId('channel_required_attributes.confirm.button')).not.toBeDisabled();
    });

    it('should convert with the values, go back and show the success alert', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({});
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });

        await waitFor(() => {
            expect(Alert.alert).toHaveBeenCalledWith('', 'Test Channel is now a private channel.');
        });
        expect(convertChannelToPrivate).toHaveBeenCalledWith(serverUrl, channelId, [{field_id: 'field-1', value: 'opt-1'}]);
        expect(navigateBack).toHaveBeenCalledTimes(1);
    });

    it('should unarchive with the values and go back to Channel Info', async () => {
        jest.mocked(unarchiveChannel).mockResolvedValue({});
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps({action: ChannelRequiredAttributesAction.UNARCHIVE})}/>,
            {database, serverUrl},
        );

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });

        await waitFor(() => {
            expect(navigateBack).toHaveBeenCalledTimes(2);
        });
        expect(unarchiveChannel).toHaveBeenCalledWith(serverUrl, channelId, [{field_id: 'field-1', value: 'opt-1'}]);
        expect(convertChannelToPrivate).not.toHaveBeenCalled();
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('should not go back when the screen was left before the unarchive finished', async () => {
        let resolveUnarchive: (value: {}) => void = () => undefined;
        jest.mocked(unarchiveChannel).mockReturnValue(new Promise((resolve) => {
            resolveUnarchive = resolve;
        }));
        const {getByTestId, unmount} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps({action: ChannelRequiredAttributesAction.UNARCHIVE})}/>,
            {database, serverUrl},
        );

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });
        unmount();
        await act(async () => {
            resolveUnarchive({});
        });

        expect(unarchiveChannel).toHaveBeenCalledTimes(1);
        expect(navigateBack).not.toHaveBeenCalled();
    });

    it('should still show the success alert without going back when the screen was left before the conversion finished', async () => {
        let resolveConvert: (value: {}) => void = () => undefined;
        jest.mocked(convertChannelToPrivate).mockReturnValue(new Promise((resolve) => {
            resolveConvert = resolve;
        }));
        const {getByTestId, unmount} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });
        unmount();
        await act(async () => {
            resolveConvert({});
        });

        expect(Alert.alert).toHaveBeenCalledWith('', 'Test Channel is now a private channel.');
        expect(navigateBack).not.toHaveBeenCalled();
    });

    it('should show a legible message and refresh the attribute data when the server reports a missing required attribute', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400}});
        const {getByTestId, getByText} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });

        await waitFor(() => {
            expect(getByText(MISSING_REQUIRED_TEXT)).toBeTruthy();
        });
        expect(refreshChannelAttributeData).toHaveBeenCalledTimes(2);
        expect(refreshChannelAttributeData).toHaveBeenLastCalledWith(serverUrl, channelId);
        expect(navigateBack).not.toHaveBeenCalled();
    });

    it('should show the refresh error instead when refreshing the attribute data fails after a missing required attribute', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({error: {server_error_id: MISSING_REQUIRED_ATTRIBUTES_ERROR_ID, status_code: 400}});
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );
        jest.mocked(refreshChannelAttributeData).mockResolvedValueOnce({error: new Error('Network request failed')});

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });

        await waitFor(() => {
            expect(getByTestId('channel_required_attributes.error_text')).toHaveTextContent('Network request failed');
        });
    });

    it('should refresh the attribute fields and values on mount', () => {
        renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );

        expect(refreshChannelAttributeData).toHaveBeenCalledWith(serverUrl, channelId);
    });

    it('should show any other error, keep the picks and enable the button again', async () => {
        jest.mocked(unarchiveChannel).mockResolvedValue({error: new Error('Network request failed')});
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps({action: ChannelRequiredAttributesAction.UNARCHIVE})}/>,
            {database, serverUrl},
        );

        await pickOption(getByTestId);
        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });

        await waitFor(() => {
            expect(getByTestId('channel_required_attributes.error_text')).toHaveTextContent('Network request failed');
        });
        expect(refreshChannelAttributeData).toHaveBeenCalledTimes(1);
        expect(getByTestId('channel_attribute_form.sensitivity.chip')).toBeTruthy();
        expect(getByTestId('channel_required_attributes.confirm.button')).not.toBeDisabled();
    });

    it('should show the unsupported text and keep the button disabled when a field is blocked', () => {
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps({requiredToAsk: toAsk({fields: [], blocked: true})})}/>,
            {database, serverUrl},
        );

        expect(getByTestId('channel_required_attributes.blocked_text')).toBeTruthy();
        expect(getByTestId('channel_required_attributes.confirm.button')).toBeDisabled();
    });

    it('should show the flagged notice when unarchiving', () => {
        const {getByTestId} = renderWithEverything(
            <ChannelRequiredAttributes
                {...getBaseProps({
                    action: ChannelRequiredAttributesAction.UNARCHIVE,
                    requiredToAsk: toAsk({flagged: true}),
                })}
            />,
            {database, serverUrl},
        );

        expect(getByTestId('channel_required_attributes.flagged_notice')).toBeTruthy();
    });

    it('should enable the button and send no values when the field list empties while open', async () => {
        jest.mocked(convertChannelToPrivate).mockResolvedValue({});
        const {getByTestId, queryByTestId, rerender} = renderWithEverything(
            <ChannelRequiredAttributes {...getBaseProps()}/>,
            {database, serverUrl},
        );

        expect(getByTestId('channel_required_attributes.confirm.button')).toBeDisabled();

        rerender(<ChannelRequiredAttributes {...getBaseProps({requiredToAsk: toAsk({fields: []})})}/>);

        expect(queryByTestId('channel_attribute_form')).toBeNull();
        expect(getByTestId('channel_required_attributes.confirm.button')).not.toBeDisabled();

        await act(async () => {
            fireEvent.press(getByTestId('channel_required_attributes.confirm.button'));
        });

        await waitFor(() => {
            expect(convertChannelToPrivate).toHaveBeenCalledWith(serverUrl, channelId, []);
        });
    });
});
