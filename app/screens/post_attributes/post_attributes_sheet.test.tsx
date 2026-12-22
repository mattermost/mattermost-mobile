// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {StyleSheet} from 'react-native';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {ActionType, License} from '@constants';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import {dismissBottomSheet} from '@screens/navigation';
import {act, renderWithEverything, waitFor} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import PostAttributesSheet from './index';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';

jest.mock('@gorhom/bottom-sheet', () => {
    const {ScrollView} = require('react-native');
    return {BottomSheetScrollView: ScrollView};
});

jest.mock('@screens/bottom_sheet', () => ({
    BottomSheetContent: jest.requireActual('@screens/bottom_sheet/content').default,
}));

jest.mock('@screens/navigation', () => ({
    dismissBottomSheet: jest.fn(),
}));

const serverUrl = 'post-attributes-sheet.test.com';
const groupId = 'access_control_group';
const postId = 'post1';

const options = [
    {id: 'secret', name: 'Top Secret', color: '#C8102E'},
    {id: 'a', name: 'Alpha'},
    {id: 'b', name: 'Bravo'},
    {id: 'c', name: 'Charlie'},
    {id: 'd', name: 'Delta'},
];

const makeField = (id: string, type: PropertyFieldType, attrs: PropertyField['attrs'] = {}): PropertyField => ({
    id,
    group_id: groupId,
    name: id,
    type,
    object_type: 'post',
    target_type: 'system',
    target_id: '',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    attrs,
});

const makeValue = (fieldId: string, value: unknown, updateAt = 1): PropertyValue<unknown> => ({
    id: `val-${fieldId}`,
    field_id: fieldId,
    target_id: postId,
    target_type: 'post',
    group_id: groupId,
    value,
    create_at: 1,
    update_at: updateAt,
    delete_at: 0,
});

describe('PostAttributesSheet', () => {
    let database: Database;
    let operator: ServerDataOperator;

    const seed = async (fields: PropertyField[], values: Array<PropertyValue<unknown>>, metadata: PostMetadata = {}) => {
        await operator.handlePropertyFields({fields, prepareRecordsOnly: false});
        await operator.handlePropertyValues({values, prepareRecordsOnly: false});
        await operator.handlePosts({
            actionType: ActionType.POSTS.RECEIVED_IN_CHANNEL,
            order: [postId],
            posts: [TestHelper.fakePost({id: postId, channel_id: 'channel1', metadata})],
            prepareRecordsOnly: false,
        });
    };

    const renderSheet = () => renderWithEverything(<PostAttributesSheet postId={postId}/>, {database, serverUrl});

    beforeEach(async () => {
        jest.clearAllMocks();
        await DatabaseManager.init([serverUrl]);
        ({database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl));
        await setAccessControlGroupId(serverUrl, groupId);
        await operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: License.SKU_SHORT_NAME.EnterpriseAdvanced}}],
            prepareRecordsOnly: false,
        });
        await operator.handleConfigs({
            configs: [{id: 'BuildEnterpriseReady', value: 'true'}, {id: 'FeatureFlagPostAttributes', value: 'true'}],
            configsToDelete: [],
            prepareRecordsOnly: false,
        });
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should give every field with a value a row, the ones the chips hide behind "+N" included', async () => {
        const ids = ['f1', 'f2', 'f3', 'f4', 'f5'];
        await seed(
            ids.map((id, index) => makeField(id, 'text', {sort_order: index})),
            ids.map((id) => makeValue(id, `value of ${id}`)),
        );

        const {findByText, getByTestId} = renderSheet();

        for (const id of ids) {
            // eslint-disable-next-line no-await-in-loop
            expect(await findByText(`value of ${id}`)).toBeTruthy();
            expect(getByTestId(`post_attributes_sheet.row.${id}.label`).props.children).toBe(id);
        }
    });

    it('should show every name of a multiselect, with no "+ n more"', async () => {
        await seed([makeField('tags', 'multiselect', {options})], [makeValue('tags', ['a', 'b', 'c', 'd'])]);

        const {findByText, queryByText} = renderSheet();

        for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta']) {
            // eslint-disable-next-line no-await-in-loop
            expect(await findByText(name)).toBeTruthy();
        }
        expect(queryByText(/more/)).toBeNull();
    });

    it('should show the option colour of a select, and keep several options neutral', async () => {
        await seed(
            [makeField('level', 'select', {options, sort_order: 1}), makeField('tags', 'multiselect', {options, sort_order: 2})],
            [makeValue('level', 'secret'), makeValue('tags', ['a', 'b'])],
        );

        const {findByTestId} = renderSheet();

        const level = StyleSheet.flatten((await findByTestId('post_attributes_sheet.row.level.chip.0')).props.style);
        const levelText = StyleSheet.flatten((await findByTestId('post_attributes_sheet.row.level.chip.0.value')).props.style);
        const tags = StyleSheet.flatten((await findByTestId('post_attributes_sheet.row.tags.chip.0')).props.style);
        expect(level.backgroundColor).toBe('#C8102E');
        expect(levelText.color).toBe('#FFFFFF');
        expect(tags.backgroundColor).not.toBe('#C8102E');
    });

    it('should show "—" for an always-visible field the post has no value for', async () => {
        await seed(
            [makeField('note', 'text', {sort_order: 1}), makeField('owner', 'user', {sort_order: 2, visibility: 'always'})],
            [makeValue('note', 'hello')],
        );

        const {findByText, getByTestId} = renderSheet();

        expect(await findByText('hello')).toBeTruthy();
        expect(getByTestId('post_attributes_sheet.row.owner.label').props.children).toBe('owner');
        expect(getByTestId('post_attributes_sheet.row.owner.empty').props.children).toBe('—');
        expect(getByTestId('post_attributes_sheet.row.owner.empty').props.accessibilityLabel).toBe('No value');
    });

    it('should show "—" when the only option the value names is gone from the field', async () => {
        await seed([makeField('level', 'select', {options, visibility: 'always'})], [makeValue('level', 'deleted-option')]);

        const {findByTestId} = renderSheet();

        expect((await findByTestId('post_attributes_sheet.row.level.empty')).props.children).toBe('—');
    });

    it('should leave out the fields without a value that are when_set or say nothing, and the ones that are hidden', async () => {
        await seed(
            [
                makeField('shown', 'text', {sort_order: 1}),
                makeField('always_empty', 'text', {sort_order: 2, visibility: 'always'}),
                makeField('when_set_empty', 'text', {sort_order: 3, visibility: 'when_set'}),
                makeField('missing_empty', 'text', {sort_order: 4}),
                makeField('gone_options', 'select', {sort_order: 5, options}),
                makeField('hidden_empty', 'text', {sort_order: 6, visibility: 'hidden'}),
                makeField('hidden_set', 'text', {sort_order: 7, visibility: 'hidden'}),
            ],
            [makeValue('shown', 'hello'), makeValue('gone_options', 'deleted-option'), makeValue('hidden_set', 'secret value')],
        );

        const {findByText, queryByTestId, queryByText} = renderSheet();

        expect(await findByText('hello')).toBeTruthy();
        expect(queryByTestId('post_attributes_sheet.row.always_empty.empty')).toBeTruthy();
        for (const id of ['when_set_empty', 'missing_empty', 'gone_options', 'hidden_empty', 'hidden_set']) {
            expect(queryByTestId(`post_attributes_sheet.row.${id}`)).toBeNull();
        }
        expect(queryByText('secret value')).toBeNull();
    });

    it('should show a long text value in full, on as many lines as it needs', async () => {
        const text = 'This value is long enough to need several lines on a phone, and it must be readable to its end';
        await seed([makeField('note', 'text')], [makeValue('note', text)]);

        const {findByTestId} = renderSheet();

        const value = await findByTestId('post_attributes_sheet.row.note.value');
        expect(value.props.children).toBe(text);
        expect(value.props.numberOfLines).toBeUndefined();
    });

    it('should name the users of a multiuser value', async () => {
        await operator.handleUsers({
            users: [TestHelper.fakeUser({id: 'user1', username: 'maria', first_name: '', last_name: '', nickname: ''}), TestHelper.fakeUser({id: 'user2', username: 'omar', first_name: '', last_name: '', nickname: ''})],
            prepareRecordsOnly: false,
        });
        await seed([makeField('reviewers', 'multiuser')], [makeValue('reviewers', ['user1', 'user2'])]);

        const {findByText} = renderSheet();

        expect(await findByText('maria')).toBeTruthy();
        expect(await findByText('omar')).toBeTruthy();
    });

    it('should show "Attributes unavailable", and not the stored values, when the server could not load them', async () => {
        await seed([makeField('note', 'text')], [makeValue('note', 'stale')], {property_values_unavailable: true});

        const {findByText, queryByText, queryByTestId} = renderSheet();

        expect(await findByText('Attributes unavailable')).toBeTruthy();
        expect(queryByText('stale')).toBeNull();
        expect(queryByTestId('post_attributes_sheet.row.note')).toBeNull();
    });

    it('should show no rows while post attributes are off', async () => {
        await seed([makeField('note', 'text')], [makeValue('note', 'hello')]);
        await operator.handleConfigs({configs: [{id: 'FeatureFlagPostAttributes', value: 'false'}], configsToDelete: [], prepareRecordsOnly: false});

        const {queryByText, findByText} = renderSheet();

        expect(await findByText('Attributes')).toBeTruthy();
        expect(queryByText('hello')).toBeNull();
    });

    it('should update a row when its value changes in the database while the sheet is open', async () => {
        await seed([makeField('note', 'text', {sort_order: 1}), makeField('owner', 'text', {sort_order: 2, visibility: 'always'})], [makeValue('note', 'before')]);

        const {findByText, queryByText, getByTestId} = renderSheet();
        expect(await findByText('before')).toBeTruthy();
        expect(getByTestId('post_attributes_sheet.row.owner.empty')).toBeTruthy();

        await act(async () => {
            await operator.handlePropertyValues({values: [makeValue('note', 'after', 2), makeValue('owner', 'new value', 2)], prepareRecordsOnly: false});
        });

        expect(await findByText('after')).toBeTruthy();
        expect(await findByText('new value')).toBeTruthy();
        expect(queryByText('before')).toBeNull();
        expect(queryByText('owner', {exact: true})).toBeTruthy();
    });

    it('should show "—" again when a value is removed while the sheet is open', async () => {
        await seed([makeField('note', 'text', {visibility: 'always'})], [makeValue('note', 'before')]);

        const {findByText, findByTestId} = renderSheet();
        expect(await findByText('before')).toBeTruthy();

        await act(async () => {
            const [stored] = await database.get('PropertyValue').query().fetch();
            await database.write(() => stored.destroyPermanently());
        });

        expect((await findByTestId('post_attributes_sheet.row.note.empty')).props.children).toBe('—');
    });

    it('should drop a row when its field turns hidden while the sheet is open', async () => {
        await seed([makeField('note', 'text', {sort_order: 1}), makeField('other', 'text', {sort_order: 2})], [makeValue('note', 'visible note'), makeValue('other', 'other value')]);

        const {findByText, queryByText} = renderSheet();
        expect(await findByText('visible note')).toBeTruthy();

        await act(async () => {
            await operator.handlePropertyFields({fields: [{...makeField('note', 'text', {sort_order: 1, visibility: 'hidden'}), update_at: 2}], prepareRecordsOnly: false});
        });

        await waitFor(() => expect(queryByText('visible note')).toBeNull());
        expect(await findByText('other value')).toBeTruthy();
    });

    it('should close when the post is deleted while the sheet is open', async () => {
        await seed([makeField('note', 'text')], [makeValue('note', 'hello')]);

        const {findByText} = renderSheet();
        expect(await findByText('hello')).toBeTruthy();
        expect(dismissBottomSheet).not.toHaveBeenCalled();

        await act(async () => {
            const [stored] = await database.get('Post').query().fetch();
            await database.write(() => stored.destroyPermanently());
        });

        await waitFor(() => expect(dismissBottomSheet).toHaveBeenCalledTimes(1));
    });
});
