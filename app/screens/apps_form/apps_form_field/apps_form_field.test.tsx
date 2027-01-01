// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent} from '@testing-library/react-native';
import moment from 'moment-timezone';
import React from 'react';

import * as fileActions from '@actions/remote/file';
import * as integrationActions from '@actions/remote/integrations';
import {AppFieldTypes} from '@constants/apps';
import DatabaseManager from '@database/manager';
import {renderWithEverything} from '@test/intl-test-helper';

import AppsFormField from './apps_form_field';

import type {Database} from '@nozbe/watermelondb';

jest.mock('@actions/remote/integrations');

const serverUrl = 'http://localhost:8065';

function getProps(field: Partial<AppField> = {}) {
    return {
        field: {name: 'dt', type: AppFieldTypes.DATETIME, ...field} as AppField,
        name: 'dt',
        value: '',
        onChange: jest.fn(),
        performLookup: jest.fn(),
        userTimezone: 'UTC',
        isMilitaryTime: false,
    };
}

describe('AppsFormField timezone indicator', () => {
    let database: Database;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('renders the timezone abbreviation when the field sets a location_timezone', () => {
        const locationTimezone = 'Asia/Tokyo';

        // Derive the expected abbreviation the same way the component does, so the
        // assertion stays correct regardless of moment-timezone's abbreviation data.
        const expectedAbbr = moment.tz(locationTimezone).format('z');

        const {getByText} = renderWithEverything(
            <AppsFormField {...getProps({datetime_config: {location_timezone: locationTimezone}})}/>,
            {database, serverUrl},
        );

        expect(getByText(`Times in ${expectedAbbr}`)).toBeTruthy();
    });

    it('does not render the timezone indicator when no location_timezone is set', () => {
        const {queryByText} = renderWithEverything(
            <AppsFormField {...getProps()}/>,
            {database, serverUrl},
        );

        expect(queryByText(/^Times in/)).toBeNull();
    });
});

describe('AppsFormField action_button', () => {
    let database: Database;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
        jest.clearAllMocks();
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('renders a button with the field label', () => {
        const {getByText} = renderWithEverything(
            <AppsFormField
                {...getProps({
                    type: AppFieldTypes.ACTION_BUTTON,
                    label: 'Do the thing',
                    action_button_url: '/plugins/myplugin/actions/do-thing',
                    action_button_context: {action: 'do-thing'},
                })}
            />,
            {database, serverUrl},
        );

        expect(getByText('Do the thing')).toBeTruthy();
    });

    it('renders the field description beside the button', () => {
        const {getByTestId, getByText} = renderWithEverything(
            <AppsFormField
                {...getProps({
                    type: AppFieldTypes.ACTION_BUTTON,
                    label: 'Schedule',
                    description: 'Sortie 1',
                    action_button_url: '/plugins/myplugin/actions/schedule',
                })}
            />,
            {database, serverUrl},
        );

        expect(getByTestId('AppFormElement.dt.description')).toBeTruthy();
        expect(getByText('Sortie 1')).toBeTruthy();
    });

    it('calls executeDialogAction with the action url and context on press', async () => {
        jest.mocked(integrationActions.executeDialogAction).mockResolvedValue({data: {trigger_id: 'trigger1'}});

        const actionButtonUrl = '/plugins/myplugin/actions/do-thing';
        const actionButtonContext = {action: 'do-thing'};

        const {getByText} = renderWithEverything(
            <AppsFormField
                {...getProps({
                    type: AppFieldTypes.ACTION_BUTTON,
                    label: 'Do the thing',
                    action_button_url: actionButtonUrl,
                    action_button_context: actionButtonContext,
                })}
            />,
            {database, serverUrl},
        );

        fireEvent.press(getByText('Do the thing'));

        await act(async () => {
            await new Promise((resolve) => process.nextTick(resolve));
        });

        expect(integrationActions.executeDialogAction).toHaveBeenCalledWith(
            serverUrl,
            actionButtonUrl,
            actionButtonContext,
        );
    });
});

// Servers 11.9 to 11.11 accept either `manual_time_entry` or the deprecated
// `allow_manual_time_entry`; 12.0 removed the deprecated one (MM-68396). Reading only one name
// leaves the other half of the fleet showing the time picker instead of the text field.
describe('AppsFormField manual time entry', () => {
    let database: Database;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    // The time button is what reveals the manual input, so tapping it is the only observation point.
    const renderAndOpenTimeEntry = (datetimeConfig?: DateTimeConfig) => {
        const rendered = renderWithEverything(
            <AppsFormField {...getProps(datetimeConfig ? {datetime_config: datetimeConfig} : {})}/>,
            {database, serverUrl},
        );

        fireEvent.press(rendered.getByTestId('AppFormElement.dt.time.button'));

        return rendered;
    };

    it('should enable manual time entry from manual_time_entry', () => {
        const {queryByTestId} = renderAndOpenTimeEntry({manual_time_entry: true});

        expect(queryByTestId('AppFormElement.dt.manual_time.input')).toBeTruthy();
    });

    it('should enable manual time entry from the deprecated allow_manual_time_entry', () => {
        const {queryByTestId} = renderAndOpenTimeEntry({allow_manual_time_entry: true});

        expect(queryByTestId('AppFormElement.dt.manual_time.input')).toBeTruthy();
    });

    it('should let manual_time_entry false win over the deprecated key', () => {
        const {queryByTestId} = renderAndOpenTimeEntry({manual_time_entry: false, allow_manual_time_entry: true});

        expect(queryByTestId('AppFormElement.dt.manual_time.input')).toBeNull();
    });

    it('should not render the manual input when neither key is set', () => {
        const {queryByTestId} = renderAndOpenTimeEntry();

        expect(queryByTestId('AppFormElement.dt.manual_time.input')).toBeNull();
    });
});

describe('AppsFormField preview', () => {
    let database: Database;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
        jest.spyOn(fileActions, 'fetchFilesInfo').mockResolvedValue({files: []});
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
        jest.restoreAllMocks();
    });

    it('renders the preview, not a text input holding the file ID', async () => {
        const {getByTestId, getByText, findByText, queryByDisplayValue} = renderWithEverything(
            <AppsFormField
                {...getProps({
                    type: AppFieldTypes.PREVIEW,
                    label: 'Load plan',
                    preview_file_id: 'abcdefghijklmnopqrstuvwxyz',
                })}
            />,
            {database, serverUrl},
        );

        fireEvent(getByTestId('AppFormElement.dt'), 'layout', {nativeEvent: {layout: {width: 300, height: 0, x: 0, y: 0}}});

        expect(getByText('Load plan')).toBeTruthy();
        expect(await findByText('Preview unavailable')).toBeTruthy();
        expect(queryByDisplayValue('abcdefghijklmnopqrstuvwxyz')).toBeNull();
    });
});
