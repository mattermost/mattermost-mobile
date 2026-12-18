// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Preferences} from '@constants';
import TestHelper from '@test/test_helper';

import {
    buildPostAttributeChip,
    buildPostAttributeChips,
    buildPostAttributeRows,
    getPostAttributeChipColors,
    getPostAttributeUserIds,
    getPostAttributeVisibility,
    hasPostAttributeContent,
    isPostAttributeChipVisible,
    isPostAttributeRowVisible,
    postAttributesSignature,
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

    it('should draw no chip for a hidden field, nor count it behind "+N"', () => {
        const fields = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => makeField({id, type: 'text', attrs: {visibility: id === 'a2' ? 'hidden' : 'when_set'}}));
        const attributes = resolvePostAttributes(fields, fields.map((f) => ({fieldId: f.id, value: `v ${f.id}`})));

        const {all, visible, hiddenCount} = buildPostAttributeChips(attributes, {...chipOptions, users: []});

        expect(all.map((chip) => chip.fieldId)).toEqual(['a1', 'a3', 'a4', 'a5']);
        expect(visible.map((chip) => chip.fieldId)).toEqual(['a1', 'a3', 'a4']);
        expect(hiddenCount).toBe(1);
    });

    it('should return every chip in all, the ones behind "+N" included', () => {
        const fields = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => makeField({id, type: 'text'}));
        const attributes = resolvePostAttributes(fields, fields.map((f) => ({fieldId: f.id, value: `v ${f.id}`})));

        const {all, visible} = buildPostAttributeChips(attributes, {...chipOptions, users: []});

        expect(all.map((chip) => chip.fieldId)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
        expect(visible).toHaveLength(3);
    });
});

describe('resolvePostAttributes with includeUnset', () => {
    it('should keep the fields without a value, in the same order as the ones with one', () => {
        const fields = [
            makeField({id: 'b', type: 'text', attrs: {sort_order: 2}}),
            makeField({id: 'a', type: 'text', attrs: {sort_order: 1}}),
            makeField({id: 'c', type: 'multiselect', attrs: {sort_order: 3, options}}),
        ];
        const values = [{fieldId: 'b', value: 'x'}, {fieldId: 'c', value: []}];

        expect(resolvePostAttributes(fields, values).map((attribute) => attribute.field.id)).toEqual(['b']);
        expect(resolvePostAttributes(fields, values, true).map((attribute) => attribute.field.id)).toEqual(['a', 'b', 'c']);
    });
});

describe('buildPostAttributeRows', () => {
    const rowOptions = {theme, users: [] as UserModel[], locale: 'en', teammateNameDisplay: 'username'};

    it('should give a multiselect every name, where its chip reads "{first} + {n} more"', () => {
        const attributes = resolvePostAttributes([makeField({id: 'tags', type: 'multiselect', attrs: {options}})], [{fieldId: 'tags', value: ['a', 'b', 'c', 'd']}]);

        const [row] = buildPostAttributeRows(attributes, rowOptions);
        const chip = buildPostAttributeChip(attributes[0], chipOptions);

        expect(row.values).toEqual(['A', 'B', 'C', 'D']);
        expect(row.asChips).toBe(true);
        expect(chip?.text).toBe('A + 3 more');
    });

    it('should colour a row that shows one coloured option, and leave several options neutral', () => {
        const fields = [makeField({id: 'one', type: 'select', attrs: {options}}), makeField({id: 'two', type: 'multiselect', attrs: {options}})];
        const attributes = resolvePostAttributes(fields, [{fieldId: 'one', value: 'a'}, {fieldId: 'two', value: ['a', 'b']}]);

        const [one, two] = buildPostAttributeRows(attributes, rowOptions);

        expect(one.colors).toEqual({backgroundColor: '#C8102E', color: '#FFFFFF'});
        expect(two.colors).toBeUndefined();
    });

    it('should give a text value as text, whole, and a long one is not cut', () => {
        const text = 'x'.repeat(64);
        const attributes = resolvePostAttributes([makeField({id: 'note', type: 'text'})], [{fieldId: 'note', value: text}]);

        const [row] = buildPostAttributeRows(attributes, rowOptions);

        expect(row.values).toEqual([text]);
        expect(row.asChips).toBe(false);
    });

    it('should give no values to an always-visible field without a value, and to one whose options are all gone', () => {
        const fields = [
            makeField({id: 'note', type: 'text', attrs: {visibility: 'always'}}),
            makeField({id: 'level', type: 'select', attrs: {options, visibility: 'always'}}),
        ];
        const attributes = resolvePostAttributes(fields, [{fieldId: 'level', value: 'gone'}], true);

        const rows = buildPostAttributeRows(attributes, rowOptions);

        expect(rows.map((row) => [row.fieldId, row.values])).toEqual([['level', []], ['note', []]]);
    });

    it('should leave out the fields that are hidden, or that are when_set (or say nothing) and have no value', () => {
        const fields = [
            makeField({id: 'always_set', type: 'text', attrs: {visibility: 'always', sort_order: 1}}),
            makeField({id: 'always_empty', type: 'text', attrs: {visibility: 'always', sort_order: 2}}),
            makeField({id: 'when_set_set', type: 'text', attrs: {visibility: 'when_set', sort_order: 3}}),
            makeField({id: 'when_set_empty', type: 'text', attrs: {visibility: 'when_set', sort_order: 4}}),
            makeField({id: 'missing_set', type: 'text', attrs: {sort_order: 5}}),
            makeField({id: 'missing_empty', type: 'text', attrs: {sort_order: 6}}),
            makeField({id: 'hidden_set', type: 'text', attrs: {visibility: 'hidden', sort_order: 7}}),
            makeField({id: 'hidden_empty', type: 'text', attrs: {visibility: 'hidden', sort_order: 8}}),
        ];
        const values = ['always_set', 'when_set_set', 'missing_set', 'hidden_set'].map((fieldId) => ({fieldId, value: 'x'}));
        const attributes = resolvePostAttributes(fields, values, true);

        const rows = buildPostAttributeRows(attributes, rowOptions);

        expect(rows.map((row) => row.fieldId)).toEqual(['always_set', 'always_empty', 'when_set_set', 'missing_set']);
        expect(rows.find((row) => row.fieldId === 'always_empty')?.values).toEqual([]);
    });

    it('should name users, and "Someone" for a profile that is not stored yet', () => {
        const user = {id: 'u1', username: 'maria', firstName: '', lastName: '', nickname: ''} as unknown as UserModel;
        const attributes = resolvePostAttributes([makeField({id: 'reviewers', type: 'multiuser'})], [{fieldId: 'reviewers', value: ['u1', 'u2']}]);

        const [row] = buildPostAttributeRows(attributes, {...rowOptions, users: [user]});

        expect(row.values).toEqual(['maria', 'Someone']);
        expect(row.asChips).toBe(true);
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

describe('post attribute visibility', () => {
    const optionsField = (visibility?: string) => makeField({id: 'level', type: 'select', attrs: {options, ...(visibility ? {visibility} : {})} as ChannelAttributeField['attrs']});
    const textField = (visibility?: string) => makeField({id: 'note', type: 'text', attrs: visibility ? {visibility} as ChannelAttributeField['attrs'] : {}});

    it.each([
        ['always', 'always'],
        ['when_set', 'when_set'],
        ['hidden', 'hidden'],
        [undefined, 'when_set'],
        ['unheard of', 'when_set'],
    ])('should read visibility %s as %s', (visibility, expected) => {
        expect(getPostAttributeVisibility(textField(visibility))).toBe(expected);
    });

    describe.each([
        ['with a value', {fieldId: 'note', value: 'x'}, true],
        ['without a value', undefined, false],
    ])('on a text field %s', (_label, value, hasContent) => {
        const attribute = (visibility?: string) => resolvePostAttributes([textField(visibility)], value ? [value] : [], true)[0];

        it.each([
            ['always', hasContent, true],
            ['when_set', hasContent, hasContent],
            [undefined, hasContent, hasContent],
            ['hidden', false, false],
        ])('should treat visibility %s as chip %s and row %s', (visibility, chip, row) => {
            expect(isPostAttributeChipVisible(attribute(visibility))).toBe(chip);
            expect(isPostAttributeRowVisible(attribute(visibility))).toBe(row);
        });
    });

    it('should count an option-backed value as content only when an option it names is still on the field', () => {
        const attribute = (value: unknown) => resolvePostAttributes([optionsField()], [{fieldId: 'level', value}], true)[0];

        expect(hasPostAttributeContent(attribute('a'))).toBe(true);
        expect(hasPostAttributeContent(attribute('gone'))).toBe(false);
        expect(hasPostAttributeContent(attribute(''))).toBe(false);
    });

    it('should count a list value as content only when it is not empty, and a multiselect only when an option remains', () => {
        const users = resolvePostAttributes([makeField({id: 'reviewers', type: 'multiuser'})], [{fieldId: 'reviewers', value: []}], true)[0];
        const someone = resolvePostAttributes([makeField({id: 'reviewers', type: 'multiuser'})], [{fieldId: 'reviewers', value: ['u1']}], true)[0];
        const tags = resolvePostAttributes([makeField({id: 'tags', type: 'multiselect', attrs: {options}})], [{fieldId: 'tags', value: ['gone', 'b']}], true)[0];
        const goneTags = resolvePostAttributes([makeField({id: 'tags', type: 'multiselect', attrs: {options}})], [{fieldId: 'tags', value: ['gone']}], true)[0];

        expect(hasPostAttributeContent(users)).toBe(false);
        expect(hasPostAttributeContent(someone)).toBe(true);
        expect(hasPostAttributeContent(tags)).toBe(true);
        expect(hasPostAttributeContent(goneTags)).toBe(false);
    });

    it('should tell two sets of attributes apart when only a field\'s visibility changes', () => {
        const values = [{fieldId: 'note', value: 'x'}];
        const before = resolvePostAttributes([textField('when_set')], values);
        const after = resolvePostAttributes([textField('hidden')], values);

        expect(postAttributesSignature(before)).not.toBe(postAttributesSignature(after));
        expect(postAttributesSignature(before)).toBe(postAttributesSignature(resolvePostAttributes([textField()], values)));
    });
});
