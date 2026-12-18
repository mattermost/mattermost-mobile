// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Preferences} from '@constants';
import TestHelper from '@test/test_helper';

import {
    buildPostAttributeChip,
    buildPostAttributeChips,
    getPostAttributeChipColors,
    getPostAttributeUserIds,
    resolvePostAttributes,
} from './post_attributes';

import type UserModel from '@typings/database/models/servers/user';
import type {ChannelAttributeField} from '@utils/channel_attributes';

const theme = Preferences.THEMES.denim;

const makeField = (overrides: Partial<ChannelAttributeField> & Pick<ChannelAttributeField, 'id' | 'type'>): ChannelAttributeField => ({
    name: overrides.id,
    attrs: {},
    permissionValues: '',
    ...overrides,
} as ChannelAttributeField);

const options = [
    {id: 'a', name: 'A', color: '#C8102E'},
    {id: 'b', name: 'B', color: '#0033A0'},
    {id: 'c', name: 'C'},
    {id: 'd', name: 'D'},
];

const resolve = (field: ChannelAttributeField, value: unknown) => resolvePostAttributes([field], [{fieldId: field.id, value}])[0];

const chipOptions = {
    theme,
    usersById: new Map<string, UserModel>(),
    locale: 'en',
    teammateNameDisplay: 'username',
    formatMore: (first: string, count: number) => `${first} + ${count} more`,
};

describe('getPostAttributeChipColors', () => {
    it('should derive the text colour from a six-digit hex background', () => {
        expect(getPostAttributeChipColors('#C8102E', theme)).toEqual({backgroundColor: '#C8102E', color: '#FFFFFF'});
        expect(getPostAttributeChipColors('#F7EA48', theme)).toEqual({backgroundColor: '#F7EA48', color: '#000000'});
    });

    it('should add the missing # to a hex without one', () => {
        expect(getPostAttributeChipColors('ff0000', theme)?.backgroundColor).toBe('#ff0000');
    });

    it.each([
        ['three-digit hex', '#f00'],
        ['eight-digit hex', '#C8102E00'],
        ['six characters that are not hex', 'zzzzzz'],
        ['an unknown name', 'chartreuse'],
        ['light_grey', 'light_grey'],
        ['light_gray', 'light_gray'],
        ['a name every object inherits', 'constructor'],
        ['an empty string', ''],
        ['undefined', undefined],
    ])('should keep the neutral chip for %s', (_, color) => {
        expect(getPostAttributeChipColors(color, theme)).toBeUndefined();
    });

    it('should colour a palette name, with the text colour derived from it', () => {
        expect(getPostAttributeChipColors('blue', theme)).toEqual({backgroundColor: '#aec9f5', color: '#000000'});
        expect(getPostAttributeChipColors('default', theme)?.backgroundColor).toBe('#f0f0f1');
    });

    it('should follow the theme for the semantic names', () => {
        expect(getPostAttributeChipColors('dark_red', theme)).toEqual({backgroundColor: theme.errorTextColor, color: '#FFF'});
        expect(getPostAttributeChipColors('light_blue', theme)).toEqual({backgroundColor: theme.sidebarTextActiveBorder, color: '#FFF'});
        expect(getPostAttributeChipColors('dark_blue', theme)?.color).toBe('#FFF');
    });
});

describe('resolvePostAttributes', () => {
    it('should keep only the attributes the post has a value for, in sort order then name order', () => {
        const fields = [
            makeField({id: 'zeta', type: 'text'}),
            makeField({id: 'alpha', type: 'text'}),
            makeField({id: 'first', type: 'text', attrs: {sort_order: 1}}),
            makeField({id: 'unset', type: 'text'}),
            makeField({id: 'empty-list', type: 'multiselect', attrs: {options}}),
        ];
        const values = [
            {fieldId: 'zeta', value: 'z'},
            {fieldId: 'alpha', value: 'a'},
            {fieldId: 'first', value: 'f'},
            {fieldId: 'empty-list', value: []},
        ];

        expect(resolvePostAttributes(fields, values).map((a) => a.field.id)).toEqual(['first', 'alpha', 'zeta']);
    });
});

describe('buildPostAttributeChip', () => {
    it('should show a text value as it is, neutral', () => {
        const chip = buildPostAttributeChip(resolve(makeField({id: 'note', type: 'text', attrs: {display_name: 'Note'}}), 'hello'), chipOptions);

        expect(chip).toEqual({fieldId: 'note', label: 'Note', text: 'hello', colors: undefined});
    });

    it('should show the option name of a select, in the colour of the option', () => {
        const chip = buildPostAttributeChip(resolve(makeField({id: 'status', type: 'select', attrs: {options}}), 'a'), chipOptions);

        expect(chip?.text).toBe('A');
        expect(chip?.colors).toEqual({backgroundColor: '#C8102E', color: '#FFFFFF'});
    });

    it('should show a multiselect with one option in that option\'s colour', () => {
        const chip = buildPostAttributeChip(resolve(makeField({id: 'tags', type: 'multiselect', attrs: {options}}), ['b']), chipOptions);

        expect(chip?.text).toBe('B');
        expect(chip?.colors?.backgroundColor).toBe('#0033A0');
    });

    it('should join two options with a comma and keep the chip neutral even when both are coloured', () => {
        const chip = buildPostAttributeChip(resolve(makeField({id: 'tags', type: 'multiselect', attrs: {options}}), ['a', 'b']), chipOptions);

        expect(chip?.text).toBe('A, B');
        expect(chip?.colors).toBeUndefined();
    });

    it('should say how many more there are from three options up', () => {
        const three = buildPostAttributeChip(resolve(makeField({id: 'tags', type: 'multiselect', attrs: {options}}), ['a', 'b', 'c']), chipOptions);
        const four = buildPostAttributeChip(resolve(makeField({id: 'tags', type: 'multiselect', attrs: {options}}), ['a', 'b', 'c', 'd']), chipOptions);

        expect(three?.text).toBe('A + 2 more');
        expect(four?.text).toBe('A + 3 more');
    });

    it('should leave out an option the field no longer has, and show no chip when none is left', () => {
        const field = makeField({id: 'tags', type: 'multiselect', attrs: {options}});

        expect(buildPostAttributeChip(resolve(field, ['a', 'deleted']), chipOptions)?.text).toBe('A');
        expect(buildPostAttributeChip(resolve(field, ['deleted']), chipOptions)).toBeUndefined();
    });

    it('should show the names of the users of a user and a multiuser attribute, with the same join rule', () => {
        const users = ['u1', 'u2', 'u3'].map((id) => TestHelper.fakeUserModel({id, username: `user_${id}`, firstName: '', lastName: '', nickname: ''}));
        const usersById = new Map(users.map((user) => [user.id, user]));

        const one = buildPostAttributeChip(resolve(makeField({id: 'owner', type: 'user'}), 'u1'), {...chipOptions, usersById});
        const two = buildPostAttributeChip(resolve(makeField({id: 'reviewers', type: 'multiuser'}), ['u1', 'u2']), {...chipOptions, usersById});
        const three = buildPostAttributeChip(resolve(makeField({id: 'reviewers', type: 'multiuser'}), ['u1', 'u2', 'u3']), {...chipOptions, usersById});

        expect(one?.text).toBe('user_u1');
        expect(two?.text).toBe('user_u1, user_u2');
        expect(three?.text).toBe('user_u1 + 2 more');
        expect(one?.colors).toBeUndefined();
    });

    it('should name a user whose profile is not stored yet "Someone"', () => {
        const chip = buildPostAttributeChip(resolve(makeField({id: 'owner', type: 'user'}), 'unknown-user'), chipOptions);

        expect(chip?.text).toBe('Someone');
    });

    it('should show the option names of a hierarchical value the field carries, and the ids when it does not', () => {
        const withNames = buildPostAttributeChip(resolve(makeField({id: 'tree', type: 'graph' as PropertyFieldType, attrs: {options}}), ['a', 'c']), chipOptions);
        const withoutNames = buildPostAttributeChip(resolve(makeField({id: 'tree', type: 'graph' as PropertyFieldType}), ['id1', 'id2']), chipOptions);

        expect(withNames?.text).toBe('A, C');
        expect(withoutNames?.text).toBe('id1, id2');
    });
});

describe('buildPostAttributeChips', () => {
    it('should show the first three attributes and count the rest', () => {
        const fields = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => makeField({id, type: 'text'}));
        const attributes = resolvePostAttributes(fields, fields.map((f) => ({fieldId: f.id, value: `v ${f.id}`})));

        const {visible, hiddenCount} = buildPostAttributeChips(attributes, {...chipOptions, users: []});

        expect(visible.map((chip) => chip.fieldId)).toEqual(['a1', 'a2', 'a3']);
        expect(hiddenCount).toBe(2);
    });

    it('should not count an attribute that shows no chip', () => {
        const fields = [makeField({id: 'text', type: 'text'}), makeField({id: 'tags', type: 'multiselect', attrs: {options}})];
        const attributes = resolvePostAttributes(fields, [{fieldId: 'text', value: 'x'}, {fieldId: 'tags', value: ['gone']}]);

        const {visible, hiddenCount} = buildPostAttributeChips(attributes, {...chipOptions, users: []});

        expect(visible).toHaveLength(1);
        expect(hiddenCount).toBe(0);
    });
});

describe('getPostAttributeUserIds', () => {
    it('should collect the ids of user and multiuser values only, once each', () => {
        const fields = [
            makeField({id: 'owner', type: 'user'}),
            makeField({id: 'reviewers', type: 'multiuser'}),
            makeField({id: 'note', type: 'text'}),
        ];
        const attributes = resolvePostAttributes(fields, [
            {fieldId: 'owner', value: 'u1'},
            {fieldId: 'reviewers', value: ['u1', 'u2']},
            {fieldId: 'note', value: 'u3'},
        ]);

        expect(getPostAttributeUserIds(attributes)).toEqual(['u1', 'u2']);
    });
});
