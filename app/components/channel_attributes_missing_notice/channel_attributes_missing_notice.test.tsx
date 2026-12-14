// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent} from '@testing-library/react-native';
import React from 'react';

import DatabaseManager from '@database/manager';
import {openChannelInfoForAttribute} from '@screens/navigation';
import {renderWithEverything} from '@test/intl-test-helper';

import ChannelAttributesMissingNotice from './channel_attributes_missing_notice';

import {MissingNoticeGate} from './index';

import type {Database} from '@nozbe/watermelondb';
import type {ChannelAttributeField} from '@utils/channel_attributes';

jest.mock('@screens/navigation', () => ({
    openChannelInfoForAttribute: jest.fn(),
}));

const serverUrl = 'channel-attributes-missing-notice.test.com';
const channelId = 'channel-1';

const field = (id: string, name: string): ChannelAttributeField => ({
    id,
    name,
    type: 'select',
    attrs: {required: true},
    permissionValues: 'admin',
} as ChannelAttributeField);

const fields = [field('f1', 'sensitivity'), field('f2', 'region')];

let database: Database;

beforeEach(async () => {
    await DatabaseManager.init([serverUrl]);
    database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    jest.clearAllMocks();
});

afterEach(async () => {
    await DatabaseManager.destroyServerDatabase(serverUrl);
});

describe('ChannelAttributesMissingNotice', () => {
    it('should render the notice text and the Add values button', () => {
        const {getByTestId, getByText} = renderWithEverything(
            <ChannelAttributesMissingNotice
                channelId={channelId}
                groupCallsAllowed={true}
                fields={fields}
                top={0}
                onHeightChange={jest.fn()}
            />,
            {database, serverUrl},
        );

        expect(getByTestId('channel.missing_attributes_notice')).toBeTruthy();
        expect(getByText('Channel attribute values are missing')).toBeTruthy();
        expect(getByText('Add values')).toBeTruthy();
    });

    it('should open Channel Info on the first missing field when Add values is tapped', () => {
        const {getByTestId} = renderWithEverything(
            <ChannelAttributesMissingNotice
                channelId={channelId}
                groupCallsAllowed={false}
                fields={fields}
                top={0}
                onHeightChange={jest.fn()}
            />,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId('channel.missing_attributes_notice.add_values.button'));

        expect(openChannelInfoForAttribute).toHaveBeenCalledTimes(1);
        expect(openChannelInfoForAttribute).toHaveBeenCalledWith(channelId, 'Channel info', false, 'f1');
    });

    it('should render nothing from the index when no field is missing', () => {
        const {queryByTestId} = renderWithEverything(
            <MissingNoticeGate
                channelId={channelId}
                groupCallsAllowed={true}
                fields={[]}
                top={0}
                onHeightChange={jest.fn()}
            />,
            {database, serverUrl},
        );

        expect(queryByTestId('channel.missing_attributes_notice')).toBeNull();
    });

    it('should report its height on layout and 0 once the last missing value is set', () => {
        const onHeightChange = jest.fn();
        const {getByTestId, rerender} = renderWithEverything(
            <MissingNoticeGate
                channelId={channelId}
                groupCallsAllowed={true}
                fields={fields}
                top={0}
                onHeightChange={onHeightChange}
            />,
            {database, serverUrl},
        );

        fireEvent(getByTestId('channel.missing_attributes_notice'), 'layout', {nativeEvent: {layout: {height: 64}}});
        expect(onHeightChange).toHaveBeenLastCalledWith(64);

        rerender(
            <MissingNoticeGate
                channelId={channelId}
                groupCallsAllowed={true}
                fields={[]}
                top={0}
                onHeightChange={onHeightChange}
            />,
        );

        expect(onHeightChange).toHaveBeenLastCalledWith(0);
    });
});
