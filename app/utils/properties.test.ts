// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {isPropertyValueTombstone, isWithheldPropertyValue} from './properties';

const makeValue = (overrides?: Partial<PropertyValue<unknown>>): PropertyValue<unknown> => ({
    id: 'value1',
    field_id: 'field1',
    target_id: 'target1',
    target_type: 'channel',
    group_id: 'group1',
    value: 'opt-1',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    ...overrides,
});

describe('isPropertyValueTombstone', () => {
    it('should be true for a value with no id', () => {
        expect(isPropertyValueTombstone(makeValue({id: '', value: null}))).toBe(true);
    });

    it('should be false for a stored value', () => {
        expect(isPropertyValueTombstone(makeValue())).toBe(false);
    });
});

describe('isWithheldPropertyValue', () => {
    it('should be true for the withheld marker', () => {
        expect(isWithheldPropertyValue(makeValue({value: {withheld: true}}))).toBe(true);
    });

    it.each([
        ['a string', 'withheld'],
        ['null', null],
        ['a list', [{withheld: true}]],
        ['an object without the flag', {other: true}],
        ['a false flag', {withheld: false}],
        ['a non-boolean flag', {withheld: 'true'}],
    ])('should be false for %s', (_name, value) => {
        expect(isWithheldPropertyValue(makeValue({value}))).toBe(false);
    });
});
