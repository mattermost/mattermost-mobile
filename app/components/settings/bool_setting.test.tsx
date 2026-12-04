// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {Screens} from '@constants';
import DatabaseManager from '@database/manager';
import {renderWithEverything, renderWithIntlAndTheme} from '@test/intl-test-helper';

import BoolSetting from './bool_setting';

import type {Database} from '@nozbe/watermelondb';

const serverUrl = 'http://localhost:8065';

const baseProps = {
    placeholder: 'Shown beside the switch',
    label: 'Enabled',
    helpText: 'Help that belongs on the row screen',
    value: true,
    onChange: jest.fn(),
    testID: 'bool',
    location: Screens.APPS_FORM,
};

describe('BoolSetting', () => {
    let database: Database;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('renders the placeholder beside the switch', () => {
        const {getByText, getByTestId} = renderWithEverything(
            <BoolSetting {...baseProps}/>,
            {database, serverUrl},
        );

        expect(getByTestId('bool.toggled.true.button')).toBeTruthy();
        expect(getByText('Shown beside the switch')).toBeTruthy();
        expect(getByText('Enabled')).toBeTruthy();
    });

    it('renders only the switch when compact', () => {
        const {queryByText, getByTestId} = renderWithIntlAndTheme(
            <BoolSetting
                {...baseProps}
                compact={true}
            />,
        );

        expect(getByTestId('bool.toggled.true.button')).toBeTruthy();
        expect(queryByText('Shown beside the switch')).toBeNull();
        expect(queryByText('Enabled')).toBeNull();
        expect(queryByText('Help that belongs on the row screen')).toBeNull();
    });
});
