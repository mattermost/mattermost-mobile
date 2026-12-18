// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, screen, waitFor} from '@testing-library/react-native';
import React from 'react';

import {View as ViewConstants} from '@constants';
import SettingsStore from '@store/settings_store';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import FloatingAutocompleteSelector from './floating_autocomplete_selector';

jest.mock('@screens/navigation', () => ({navigateToScreen: jest.fn()}));

describe('FloatingAutocompleteSelector', () => {
    const options = [
        {text: 'Pending', value: 'pending'},
        {text: 'Shipped', value: 'shipped'},
    ];

    const renderSelector = (selected?: string) => (
        <FloatingAutocompleteSelector
            label='Status'
            options={options}
            selected={selected}
            teammateNameDisplay='username'
            testID='status'
        />
    );

    it('should show the controlled selection as it changes, and clear with it', async () => {
        const {rerender} = renderWithIntlAndTheme(renderSelector('pending'));
        await waitFor(() => expect(screen.getByText('Pending')).toBeVisible());

        rerender(renderSelector('shipped'));
        await waitFor(() => expect(screen.getByText('Shipped')).toBeVisible());

        rerender(renderSelector(undefined));
        await waitFor(() => expect(screen.queryByText('Shipped')).toBeNull());
    });

    it('should keep the name of a picked channel that can no longer be looked up', async () => {
        const selectSpy = jest.spyOn(SettingsStore, 'setIntegrationsSelectCallback');
        const renderChannel = (selected?: string) => (
            <FloatingAutocompleteSelector
                label='Channel'
                dataSource={ViewConstants.DATA_SOURCE_CHANNELS}
                selected={selected}
                teammateNameDisplay='username'
                testID='channel'
            />
        );
        const {rerender} = renderWithIntlAndTheme(renderChannel());

        fireEvent.press(screen.getByText('Channel'));
        act(() => {
            selectSpy.mock.lastCall?.[0]?.({id: 'c1', display_name: 'Uncached'} as Channel);
        });
        rerender(renderChannel('c1'));

        await waitFor(() => expect(screen.getByText('Uncached')).toBeVisible());
        expect(screen.queryByText('Unknown channel')).toBeNull();

        // Refreshed into a static select whose option shares the picked ID.
        rerender(
            <FloatingAutocompleteSelector
                label='Channel'
                options={[{text: 'Static label', value: 'c1'}]}
                selected='c1'
                teammateNameDisplay='username'
                testID='channel'
            />,
        );
        await waitFor(() => expect(screen.getByText('Static label')).toBeVisible());
    });
});
