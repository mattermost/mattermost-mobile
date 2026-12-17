// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent} from '@testing-library/react-native';
import React, {type ReactElement} from 'react';

import {bottomSheet} from '@screens/navigation';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import ChannelAttributeLabels from './index';

import type {ChannelAttributeField, ResolvedChannelAttribute} from '@utils/channel_attributes';

jest.mock('@screens/navigation', () => ({
    bottomSheet: jest.fn(),
    dismissBottomSheet: jest.fn().mockResolvedValue(undefined),
}));

const resolved = (id: string, name: string, values: string[]): ResolvedChannelAttribute => ({
    field: {id, name, type: 'multiselect', attrs: {}} as ResolvedChannelAttribute['field'],
    displayValue: values.join(', '),
    displayValues: values.map((value) => ({value})),
});

const missing = (id: string, name: string): ChannelAttributeField => ({
    id,
    name,
    type: 'select',
    attrs: {required: true, display_name: name.toUpperCase()},
    permissionValues: 'admin',
} as ChannelAttributeField);

const HEADER_CHIP_TEST_ID = /^channel_attribute_labels\.chip\.[^.]+(\.set_value)?$/;

describe('ChannelAttributeLabels', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should list every attribute value in the overflow sheet, not only the hidden ones', () => {
        const attributes = [
            resolved('field-1', 'classification', ['SECRET']),
            resolved('field-2', 'program', ['ROOT', 'LEVEL2', 'LEVEL 1.1']),
        ];

        const {getByTestId, getByText, queryByTestId} = renderWithIntlAndTheme(
            <ChannelAttributeLabels attributes={attributes}/>,
        );

        // * Two values inline, the other two behind +2.
        expect(getByTestId('channel_attribute_labels.chip.classification')).toBeTruthy();
        expect(getByTestId('channel_attribute_labels.chip.program.0')).toBeTruthy();
        expect(queryByTestId('channel_attribute_labels.chip.program.1')).toBeNull();
        expect(getByText('+2')).toBeTruthy();

        fireEvent.press(getByTestId('channel_attribute_labels.overflow'));
        expect(bottomSheet).toHaveBeenCalledTimes(1);

        const renderContent = jest.mocked(bottomSheet).mock.calls[0][0] as () => ReactElement;
        const sheet = renderWithIntlAndTheme(renderContent());

        // * The sheet lists both attributes with all four values, under its own testIDs.
        expect(sheet.getByTestId('channel_attribute_labels.overflow_sheet.chip.classification.value')).toHaveTextContent('SECRET');
        expect(sheet.getByTestId('channel_attribute_labels.overflow_sheet.chip.program.0.value')).toHaveTextContent('ROOT');
        expect(sheet.getByTestId('channel_attribute_labels.overflow_sheet.chip.program.1.value')).toHaveTextContent('LEVEL2');
        expect(sheet.getByTestId('channel_attribute_labels.overflow_sheet.chip.program.2.value')).toHaveTextContent('LEVEL 1.1');
        expect(sheet.queryByTestId('channel_attribute_labels.overflow_sheet.chip.program.3.value')).toBeNull();
    });

    it('should show placeholders after the value chips, counting them toward the inline cap', () => {
        const {getAllByTestId, getByText} = renderWithIntlAndTheme(
            <ChannelAttributeLabels
                attributes={[resolved('field-1', 'classification', ['SECRET'])]}
                missingFields={[missing('field-2', 'sensitivity'), missing('field-3', 'region')]}
                onSetValuePress={jest.fn()}
            />,
        );

        // * One value and one placeholder inline, in that order; the other placeholder behind +1.
        const inline = getAllByTestId(HEADER_CHIP_TEST_ID).map((chip) => chip.props.testID);
        expect(inline).toEqual(['channel_attribute_labels.chip.classification', 'channel_attribute_labels.chip.sensitivity.set_value']);
        expect(getByText('Set SENSITIVITY')).toBeTruthy();
        expect(getByText('+1')).toBeTruthy();
    });

    it('should announce hidden placeholders as missing values, apart from hidden values', () => {
        const {getByTestId, rerender} = renderWithIntlAndTheme(
            <ChannelAttributeLabels
                attributes={[resolved('field-1', 'classification', ['SECRET'])]}
                missingFields={[missing('field-2', 'sensitivity'), missing('field-3', 'region')]}
                onSetValuePress={jest.fn()}
            />,
        );

        expect(getByTestId('channel_attribute_labels.overflow')).toHaveProp('accessibilityLabel', '1 missing attribute value');

        rerender(
            <ChannelAttributeLabels
                attributes={[resolved('field-1', 'program', ['ROOT', 'LEVEL2', 'LEVEL3'])]}
                missingFields={[missing('field-2', 'sensitivity'), missing('field-3', 'region')]}
                onSetValuePress={jest.fn()}
            />,
        );

        expect(getByTestId('channel_attribute_labels.overflow')).toHaveProp('accessibilityLabel', '1 more attribute value and 2 missing attribute values');
    });

    it('should list overflowed placeholders in the overflow sheet', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <ChannelAttributeLabels
                attributes={[resolved('field-1', 'program', ['ROOT', 'LEVEL2'])]}
                missingFields={[missing('field-2', 'region')]}
                onSetValuePress={jest.fn()}
            />,
        );

        fireEvent.press(getByTestId('channel_attribute_labels.overflow'));
        const renderContent = jest.mocked(bottomSheet).mock.calls[0][0] as () => ReactElement;
        const sheet = renderWithIntlAndTheme(renderContent());

        expect(sheet.getByTestId('channel_attribute_labels.overflow_sheet.chip.region.set_value')).toBeTruthy();
    });

    it('should call back with the field id when a placeholder is tapped', () => {
        const onSetValuePress = jest.fn();
        const {getByTestId} = renderWithIntlAndTheme(
            <ChannelAttributeLabels
                attributes={[]}
                missingFields={[missing('field-2', 'sensitivity')]}
                onSetValuePress={onSetValuePress}
            />,
        );

        fireEvent.press(getByTestId('channel_attribute_labels.chip.sensitivity.set_value'));

        expect(onSetValuePress).toHaveBeenCalledTimes(1);
        expect(onSetValuePress).toHaveBeenCalledWith('field-2');
    });
});
