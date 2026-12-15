// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q} from '@nozbe/watermelondb';

import {MM_TABLES} from '@constants/database';
import DatabaseManager from '@database/manager';

import type {PropertyFieldModel, PropertyValueModel} from '@database/models/server';
import type ServerDataOperator from '@database/operator/server_data_operator';

const {PROPERTY_FIELD, PROPERTY_VALUE} = MM_TABLES.SERVER;

const makeField = (overrides?: Partial<PropertyField>): PropertyField => ({
    id: 'field1',
    group_id: 'group1',
    name: 'classification',
    type: 'select',
    object_type: 'system',
    target_id: '',
    target_type: 'system',
    protected: false,
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    created_by: 'user1',
    updated_by: 'user1',
    ...overrides,
});

const makeValue = (overrides?: Partial<PropertyValue<string>>): PropertyValue<string> => ({
    id: 'value1',
    field_id: 'field1',
    target_id: 'target1',
    target_type: 'channel',
    group_id: 'group1',
    value: 'opt-1',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    created_by: 'user1',
    updated_by: 'user1',
    ...overrides,
});

describe('*** Operator: Properties Handlers tests ***', () => {
    let operator: ServerDataOperator;
    const serverUrl = `propertiesHandler.test.${Date.now()}.com`;

    beforeEach(async () => {
        jest.clearAllMocks();
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    const fetchFields = (groupId?: string) => {
        const collection = operator.database.get<PropertyFieldModel>(PROPERTY_FIELD);
        return (groupId ? collection.query(Q.where('group_id', groupId)) : collection.query()).fetch();
    };

    const fetchValues = (targetId?: string) => {
        const collection = operator.database.get<PropertyValueModel>(PROPERTY_VALUE);
        return (targetId ? collection.query(Q.where('target_id', targetId)) : collection.query()).fetch();
    };

    describe('=> handlePropertyFields (upsert & per-record delete)', () => {
        it('should upsert active fields', async () => {
            await operator.handlePropertyFields({fields: [makeField({id: 'f1'}), makeField({id: 'f2'})], prepareRecordsOnly: false});

            const ids = (await fetchFields()).map((f) => f.id).sort();
            expect(ids).toEqual(['f1', 'f2']);
        });

        it('should return [] without writing when no fields and no groupId are passed', async () => {
            const spy = jest.spyOn(operator, 'handleRecords');
            const result = await operator.handlePropertyFields({fields: [], prepareRecordsOnly: false});

            expect(result).toEqual([]);
            expect(spy).not.toHaveBeenCalled();
        });

        it('should delete soft-deleted fields and cascade to their values', async () => {
            await operator.handlePropertyFields({fields: [makeField({id: 'gone'}), makeField({id: 'kept'})], prepareRecordsOnly: false});
            await operator.handlePropertyValues({values: [
                makeValue({id: 'gv', field_id: 'gone'}),
                makeValue({id: 'kv', field_id: 'kept'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyFields({fields: [makeField({id: 'gone', delete_at: 5000})], prepareRecordsOnly: false});

            const fieldIds = (await fetchFields()).map((f) => f.id);
            expect(fieldIds).toEqual(['kept']);
            const valueIds = (await fetchValues()).map((v) => v.id);
            expect(valueIds).toEqual(['kv']);
        });

        it('should be a no-op when the soft-deleted field is not stored', async () => {
            const models = await operator.handlePropertyFields({fields: [makeField({id: 'missing', delete_at: 5000})], prepareRecordsOnly: false});
            expect(models).toEqual([]);
        });
    });

    describe('=> handlePropertyValues (upsert & per-record delete)', () => {
        it('should upsert active values', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'v1'}), makeValue({id: 'v2'})], prepareRecordsOnly: false});

            const ids = (await fetchValues()).map((v) => v.id).sort();
            expect(ids).toEqual(['v1', 'v2']);
        });

        it('should return [] without writing when no values and no targetId are passed', async () => {
            const spy = jest.spyOn(operator, 'handleRecords');
            const result = await operator.handlePropertyValues({values: [], prepareRecordsOnly: false});

            expect(result).toEqual([]);
            expect(spy).not.toHaveBeenCalled();
        });

        it('should delete soft-deleted values', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'gone'}), makeValue({id: 'kept'})], prepareRecordsOnly: false});

            await operator.handlePropertyValues({values: [makeValue({id: 'gone', delete_at: 5000})], prepareRecordsOnly: false});

            const ids = (await fetchValues()).map((v) => v.id);
            expect(ids).toEqual(['kept']);
        });
    });

    describe('=> handlePropertyFields (non-array resilience)', () => {
        it('should treat a non-array fields value as empty', async () => {
            // @ts-expect-error intentionally passing non-array to verify runtime guard
            const result = await operator.handlePropertyFields({fields: {}, prepareRecordsOnly: false});
            expect(result).toEqual([]);
        });

        it('should still prune by groupId when fields is non-array', async () => {
            await operator.handlePropertyFields({fields: [makeField({id: 'stale'})], prepareRecordsOnly: false});

            // @ts-expect-error intentionally passing non-array
            await operator.handlePropertyFields({fields: null, groupId: 'group1', prepareRecordsOnly: false});

            expect(await fetchFields('group1')).toHaveLength(0);
        });
    });

    describe('=> handlePropertyValues (non-array resilience)', () => {
        it('should treat a non-array values value as empty', async () => {
            // @ts-expect-error intentionally passing non-array to verify runtime guard
            const result = await operator.handlePropertyValues({values: {}, prepareRecordsOnly: false});
            expect(result).toEqual([]);
        });

        it('should still prune by targetId when values is non-array', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'stale', target_id: 'target1'})], prepareRecordsOnly: false});

            // @ts-expect-error intentionally passing non-array
            await operator.handlePropertyValues({values: null, targetId: 'target1', prepareRecordsOnly: false});

            expect(await fetchValues('target1')).toHaveLength(0);
        });
    });

    describe('=> handlePropertyFields (group sync)', () => {
        it('should upsert active fields and delete stale fields scoped to the group', async () => {
            await operator.handlePropertyFields({fields: [
                makeField({id: 'keep'}),
                makeField({id: 'stale'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyFields({
                groupId: 'group1',
                fields: [makeField({id: 'keep'}), makeField({id: 'new'})],
                prepareRecordsOnly: false,
            });

            const ids = (await fetchFields()).map((f) => f.id).sort();
            expect(ids).toEqual(['keep', 'new']);
        });

        it('should treat soft-deleted incoming fields as deletions', async () => {
            await operator.handlePropertyFields({fields: [makeField({id: 'gone'})], prepareRecordsOnly: false});

            await operator.handlePropertyFields({
                groupId: 'group1',
                fields: [makeField({id: 'gone', delete_at: 5000})],
                prepareRecordsOnly: false,
            });

            expect(await fetchFields()).toHaveLength(0);
        });

        it('should leave fields from other groups untouched', async () => {
            await operator.handlePropertyFields({fields: [
                makeField({id: 'mine', group_id: 'group1'}),
                makeField({id: 'theirs', group_id: 'group2'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyFields({
                groupId: 'group1',
                fields: [],
                prepareRecordsOnly: false,
            });

            const ids = (await fetchFields()).map((f) => f.id);
            expect(ids).toEqual(['theirs']);
        });

        it('should not write to the database when prepareRecordsOnly is true', async () => {
            await operator.handlePropertyFields({fields: [makeField({id: 'stale'})], prepareRecordsOnly: false});

            const models = await operator.handlePropertyFields({
                groupId: 'group1',
                fields: [makeField({id: 'new'})],
                prepareRecordsOnly: true,
            });

            expect(models).toHaveLength(2);
            const ids = (await fetchFields()).map((f) => f.id);
            expect(ids).toEqual(['stale']);
        });
    });

    describe('=> handlePropertyValues (update_at check)', () => {
        it('should not overwrite a stored value with an older one', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'v1', value: 'newer', update_at: 200})], prepareRecordsOnly: false});

            await operator.handlePropertyValues({values: [makeValue({id: 'v1', value: 'older', update_at: 100})], prepareRecordsOnly: false});

            const stored = await fetchValues();
            expect(stored).toHaveLength(1);
            expect(stored[0].value).toBe('newer');
            expect(stored[0].updateAt).toBe(200);
        });

        it('should rewrite a stored value that arrives again with the same update_at', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'v1', value: 'first', update_at: 200})], prepareRecordsOnly: false});

            await operator.handlePropertyValues({values: [makeValue({id: 'v1', value: 'echo', update_at: 200})], prepareRecordsOnly: false});

            const stored = await fetchValues();
            expect(stored).toHaveLength(1);
            expect(stored[0].value).toBe('echo');
        });

        it('should overwrite a stored value with a newer one', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'v1', value: 'old', update_at: 100})], prepareRecordsOnly: false});

            await operator.handlePropertyValues({values: [makeValue({id: 'v1', value: 'new', update_at: 200})], prepareRecordsOnly: false});

            const stored = await fetchValues();
            expect(stored).toHaveLength(1);
            expect(stored[0].value).toBe('new');
        });
    });

    describe('=> handlePropertyValues (target sync)', () => {
        it('should upsert active values and delete stale values scoped to the target', async () => {
            await operator.handlePropertyValues({values: [
                makeValue({id: 'keep', target_id: 'target1'}),
                makeValue({id: 'stale', target_id: 'target1'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyValues({
                targetId: 'target1',
                values: [makeValue({id: 'keep', target_id: 'target1'}), makeValue({id: 'new', target_id: 'target1'})],
                prepareRecordsOnly: false,
            });

            const ids = (await fetchValues()).map((v) => v.id).sort();
            expect(ids).toEqual(['keep', 'new']);
        });

        it('should leave values for other targets untouched', async () => {
            await operator.handlePropertyValues({values: [
                makeValue({id: 'mine', target_id: 'target1'}),
                makeValue({id: 'theirs', target_id: 'target2'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyValues({
                targetId: 'target1',
                values: [],
                prepareRecordsOnly: false,
            });

            const ids = (await fetchValues()).map((v) => v.id);
            expect(ids).toEqual(['theirs']);
        });

        it('should prune several targets of one group and leave other targets and other groups alone', async () => {
            await operator.handlePropertyValues({values: [
                makeValue({id: 'a-keep', target_id: 'A', field_id: 'f1'}),
                makeValue({id: 'a-stale', target_id: 'A', field_id: 'f2'}),
                makeValue({id: 'a-other-group', target_id: 'A', field_id: 'f3', group_id: 'group2'}),
                makeValue({id: 'b-stale', target_id: 'B', field_id: 'f1'}),
                makeValue({id: 'c-untouched', target_id: 'C', field_id: 'f1'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyValues({
                targetIds: ['A', 'B'],
                groupId: 'group1',
                values: [makeValue({id: 'a-keep', target_id: 'A', field_id: 'f1'})],
                prepareRecordsOnly: false,
            });

            const ids = (await fetchValues()).map((v) => v.id).sort();
            expect(ids).toEqual(['a-keep', 'a-other-group', 'c-untouched']);
        });

        it('should prune every target of targetIds when the list of values is empty', async () => {
            await operator.handlePropertyValues({values: [
                makeValue({id: 'a1', target_id: 'A'}),
                makeValue({id: 'b1', target_id: 'B'}),
                makeValue({id: 'c1', target_id: 'C'}),
            ],
            prepareRecordsOnly: false});

            await operator.handlePropertyValues({targetIds: ['A', 'B'], values: [], prepareRecordsOnly: false});

            const ids = (await fetchValues()).map((v) => v.id);
            expect(ids).toEqual(['c1']);
        });

        it('should warn and write nothing when there are no values, no targetId and no targetIds', async () => {
            const spy = jest.spyOn(operator, 'handleRecords');

            const result = await operator.handlePropertyValues({targetIds: [], values: [], prepareRecordsOnly: false});

            expect(result).toEqual([]);
            expect(spy).not.toHaveBeenCalled();
        });

        it('should not write to the database when prepareRecordsOnly is true', async () => {
            await operator.handlePropertyValues({values: [makeValue({id: 'stale', target_id: 'target1'})], prepareRecordsOnly: false});

            const models = await operator.handlePropertyValues({
                targetId: 'target1',
                values: [makeValue({id: 'new', target_id: 'target1'})],
                prepareRecordsOnly: true,
            });

            expect(models).toHaveLength(2);
            const ids = (await fetchValues()).map((v) => v.id);
            expect(ids).toEqual(['stale']);
        });
    });

});
