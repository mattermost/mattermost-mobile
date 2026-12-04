// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, renderHook} from '@testing-library/react-native';

import {useRequiredChannelAttributeValues} from './required_channel_attribute_values';

import type {ChannelAttributeField} from '@utils/channel_attributes';

const OPTIONS = [{id: 'opt-a', name: 'A'}, {id: 'opt-b', name: 'B'}];

const selectField = {id: 'f-select', name: 'sensitivity', type: 'select', permissionValues: 'admin', attrs: {required: true, options: OPTIONS}} as ChannelAttributeField;
const textField = {id: 'f-text', name: 'owner', type: 'text', permissionValues: 'admin', attrs: {required: true}} as ChannelAttributeField;

describe('useRequiredChannelAttributeValues', () => {
    it('should hold a set value and report allSet once every field has one', () => {
        const fields = [selectField, textField];
        const {result} = renderHook(() => useRequiredChannelAttributeValues(fields));

        act(() => {
            result.current.onChange('f-select', 'opt-a');
        });

        expect(result.current.values).toEqual({'f-select': 'opt-a'});
        expect(result.current.allSet).toBe(false);

        act(() => {
            result.current.onChange('f-text', 'alice');
        });

        expect(result.current.allSet).toBe(true);
    });

    it('should drop the key when a value is cleared', () => {
        const fields = [selectField];
        const {result} = renderHook(() => useRequiredChannelAttributeValues(fields));

        act(() => {
            result.current.onChange('f-select', 'opt-a');
        });
        act(() => {
            result.current.onChange('f-select', '');
        });

        expect(result.current.values).toEqual({});
        expect(result.current.allSet).toBe(false);
    });

    it('should prune a pick whose option was removed', () => {
        const {result, rerender} = renderHook(({fields}) => useRequiredChannelAttributeValues(fields), {initialProps: {fields: [selectField]}});

        act(() => {
            result.current.onChange('f-select', 'opt-b');
        });

        const withoutOptionB = {...selectField, attrs: {required: true, options: [OPTIONS[0]]}} as ChannelAttributeField;
        rerender({fields: [withoutOptionB]});

        expect(result.current.values).toEqual({});
        expect(result.current.allSet).toBe(false);
    });

    it('should build property values only for the set fields, in field order', () => {
        const fields = [textField, selectField];
        const {result} = renderHook(() => useRequiredChannelAttributeValues(fields));

        act(() => {
            result.current.onChange('f-select', 'opt-a');
        });

        expect(result.current.propertyValues).toEqual([{field_id: 'f-select', value: 'opt-a'}]);

        act(() => {
            result.current.onChange('f-text', 'alice');
        });

        expect(result.current.propertyValues).toEqual([
            {field_id: 'f-text', value: 'alice'},
            {field_id: 'f-select', value: 'opt-a'},
        ]);
    });
});
