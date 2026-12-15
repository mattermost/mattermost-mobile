// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {screen, waitFor} from '@testing-library/react-native';
import React from 'react';

import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import FloatingAutocompleteSelector from './floating_autocomplete_selector';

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
});
