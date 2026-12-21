// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent} from '@testing-library/react-native';
import React from 'react';

import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import AddAttributeSheet from './add_attribute_sheet';

import type {ChannelAttributeField, ResolvedChannelAttribute} from '@utils/channel_attributes';

jest.mock('@gorhom/bottom-sheet', () => {
    const {FlatList} = require('react-native');
    return {BottomSheetFlatList: FlatList};
});

const region: ResolvedChannelAttribute = {
    field: {id: 'cf-2', name: 'region', type: 'select', attrs: {options: []}, permissionValues: 'member'} as unknown as ChannelAttributeField,
    rawValue: undefined,
    option: undefined,
    displayValue: '',
    displayValues: [],
};

describe('AddAttributeSheet', () => {
    it('should select an attribute once when its row is tapped twice quickly', () => {
        const onSelect = jest.fn().mockResolvedValue(undefined);
        const {getByTestId} = renderWithIntlAndTheme(
            <AddAttributeSheet
                attributes={[region]}
                onSelect={onSelect}
            />,
        );

        const row = getByTestId('channel_info.attributes.add_sheet.region');
        fireEvent.press(row);
        fireEvent.press(row);

        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(onSelect).toHaveBeenCalledWith('cf-2');
    });
});
