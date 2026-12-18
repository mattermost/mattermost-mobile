// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.
/* eslint-disable max-lines */

import {Q, type Database} from '@nozbe/watermelondb';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {channelAttributeWriteLockKey} from '@actions/remote/channel_attributes';
import {fetchAccessControlAttributeFields, fetchChannelAttributeValues} from '@actions/remote/classification';
import {fetchPostAttributeValues, postAttributeWriteLockKey} from '@actions/remote/post_attributes';
import {MM_TABLES} from '@constants/database';
import DatabaseManager from '@database/manager';
import * as propertyQueries from '@queries/servers/properties';
import EphemeralStore from '@store/ephemeral_store';

import {handlePropertyFieldCreatedOrUpdated, handlePropertyFieldDeleted, handlePropertyValuesUpdated} from './properties';

jest.mock('@actions/remote/classification', () => ({
    accessControlWriteLockKey: (serverUrl: string) => `access-control:${serverUrl}`,
    fetchAccessControlAttributeFields: jest.fn(),
    fetchChannelAttributeValues: jest.fn(),
}));

jest.mock('@actions/remote/post_attributes', () => ({
    postAttributeWriteLockKey: (serverUrl: string, postId: string) => `post-attributes:${serverUrl}:${postId}`,
    fetchPostAttributeValues: jest.fn(),
}));

const mockedFetchChannelAttributeValues = jest.mocked(fetchChannelAttributeValues);
const mockedFetchPostAttributeValues = jest.mocked(fetchPostAttributeValues);

import type {PropertyFieldModel, PropertyValueModel} from '@database/models/server';

const {PROPERTY_FIELD, PROPERTY_VALUE} = MM_TABLES.SERVER;

const serverUrl = 'ws-properties.test.com';
const groupId = 'test_group';

const makeField = (id: string, overrides?: Partial<PropertyField>): PropertyField => ({
    id,
    group_id: groupId,
    name: `field_${id}`,
    type: 'select',
    object_type: 'template',
    target_type: 'system',
    target_id: '',
    delete_at: 0,
    create_at: 1000,
    update_at: 1000,
    attrs: {},
    ...overrides,
});

const makeValue = (fieldId: string, value: string, overrides?: Partial<PropertyValue<string>>): PropertyValue<string> => ({
    id: `val-${fieldId}`,
    target_id: 'system',
    target_type: 'system',
    group_id: groupId,
    field_id: fieldId,
    value,
    create_at: 1000,
    update_at: 1000,
    delete_at: 0,
    ...overrides,
});

const getStoredFields = async (database: Database) => {
    const records = await database.get<PropertyFieldModel>(PROPERTY_FIELD).query(Q.where('group_id', groupId)).fetch();
    return records;
};

const getStoredValues = async (database: Database, targetId: string) => {
    const records = await database.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('target_id', targetId)).fetch();
    return records;
};

beforeEach(async () => {
    await DatabaseManager.init([serverUrl]);
    jest.clearAllMocks();
});

afterEach(async () => {
    await DatabaseManager.destroyServerDatabase(serverUrl);
});

describe('handlePropertyFieldCreatedOrUpdated', () => {
    it('should add a field to the DB', async () => {
        const field = makeField('f1');
        const msg = {
            event: 'property_field_created',
            data: {property_field: JSON.stringify(field), object_type: 'template'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldCreatedOrUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const fields = await getStoredFields(database);
        expect(fields).toHaveLength(1);
        expect(fields[0].id).toBe('f1');
    });

    it('should update an existing field in the DB', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [makeField('f1')], prepareRecordsOnly: false});

        const updated = makeField('f1', {name: 'updated'});
        const msg = {
            event: 'property_field_updated',
            data: {property_field: JSON.stringify(updated), object_type: 'template'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldCreatedOrUpdated(serverUrl, msg);

        const fields = await getStoredFields(database);
        expect(fields).toHaveLength(1);
        expect(fields[0].name).toBe('updated');
    });

    it('should force a field fetch after releasing the lock when an owned field arrives before the group id is known', async () => {
        // The real fetch takes the same lock; if the handler awaited it while still
        // holding the lock, this would never resolve and the test would time out.
        jest.mocked(fetchAccessControlAttributeFields).mockImplementationOnce(() => (
            EphemeralStore.runExclusive(`access-control:${serverUrl}`, async () => ({}))
        ));

        const field = makeField('f1', {object_type: 'channel', target_type: 'system'});
        const msg = {
            event: 'property_field_created',
            data: {property_field: JSON.stringify(field), object_type: 'channel'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldCreatedOrUpdated(serverUrl, msg);

        expect(fetchAccessControlAttributeFields).toHaveBeenCalledTimes(1);
        expect(fetchAccessControlAttributeFields).toHaveBeenCalledWith(serverUrl, true);
    });

    it('should not fetch fields when the group id is already known', async () => {
        await setAccessControlGroupId(serverUrl, groupId);

        const field = makeField('f1', {object_type: 'channel'});
        const msg = {
            event: 'property_field_created',
            data: {property_field: JSON.stringify(field), object_type: 'channel'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldCreatedOrUpdated(serverUrl, msg);

        expect(fetchAccessControlAttributeFields).not.toHaveBeenCalled();
    });

    it('should ignore events with no property_field data', async () => {
        const msg = {
            event: 'property_field_created',
            data: {},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldCreatedOrUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toHaveLength(0);
    });

    it('should ignore events with invalid JSON', async () => {
        const msg = {
            event: 'property_field_created',
            data: {property_field: 'not-json'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldCreatedOrUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toHaveLength(0);
    });
});

describe('handlePropertyFieldDeleted', () => {
    it('should remove a field and its values from the DB by id', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [makeField('f1'), makeField('f2')], prepareRecordsOnly: false});
        await operator.handlePropertyValues({values: [makeValue('f1', 'v1')], prepareRecordsOnly: false});

        const msg = {
            event: 'property_field_deleted',
            data: {field_id: 'f1', object_type: 'template'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldDeleted(serverUrl, msg);

        const fields = await getStoredFields(database);
        expect(fields).toHaveLength(1);
        expect(fields[0].id).toBe('f2');
        expect(await getStoredValues(database, 'system')).toHaveLength(0);
    });

    it('should do nothing when field_id is missing', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [makeField('f1')], prepareRecordsOnly: false});

        const msg = {
            event: 'property_field_deleted',
            data: {object_type: 'template'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldDeleted(serverUrl, msg);
        expect(await getStoredFields(database)).toHaveLength(1);
    });

    it('should do nothing when field_id does not match any stored field', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [makeField('f1')], prepareRecordsOnly: false});

        const msg = {
            event: 'property_field_deleted',
            data: {field_id: 'non-existent', object_type: 'template'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyFieldDeleted(serverUrl, msg);
        expect(await getStoredFields(database)).toHaveLength(1);
    });
});

describe('handlePropertyValuesUpdated', () => {
    it('should add new values to the DB', async () => {
        const values = [makeValue('f1', 'v1'), makeValue('f2', 'v2')];
        const msg = {
            event: 'property_values_updated',
            data: {values: JSON.stringify(values)},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredValues(database, 'system')).toHaveLength(2);
    });

    it('should update existing values in the DB', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyValues({values: [makeValue('f1', 'old')], prepareRecordsOnly: false});

        const updated = [makeValue('f1', 'new')];
        const msg = {
            event: 'property_values_updated',
            data: {values: JSON.stringify(updated)},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const stored = await getStoredValues(database, 'system');
        expect(stored).toHaveLength(1);
        expect(stored[0].value).toBe('new');
    });

    it('should ignore events with no values', async () => {
        const msg = {
            event: 'property_values_updated',
            data: {},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredValues(database, 'system')).toHaveLength(0);
    });

    it('should ignore events with invalid JSON', async () => {
        const msg = {
            event: 'property_values_updated',
            data: {values: 'not-json'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredValues(database, 'system')).toHaveLength(0);
    });

    it('should ignore events with empty values array', async () => {
        const msg = {
            event: 'property_values_updated',
            data: {values: '[]'},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredValues(database, 'system')).toHaveLength(0);
    });

    it('should store channel property values by their target_id', async () => {
        const channelId = 'channel-abc';
        const channelValue = makeValue('chan-field', 'level-1', {id: 'val-chan', target_id: channelId, target_type: 'channel'});
        const msg = {
            event: 'property_values_updated',
            data: {values: JSON.stringify([channelValue])},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const stored = await getStoredValues(database, channelId);
        expect(stored).toHaveLength(1);
        expect(stored[0].value).toBe('level-1');
    });

    it('should isolate values across different target ids', async () => {
        const channelId = 'channel-xyz';
        const systemVal = makeValue('sys-field', 'sys-val');
        const channelVal = makeValue('chan-field', 'chan-val', {id: 'val-chan', target_id: channelId, target_type: 'channel'});

        const msg = {
            event: 'property_values_updated',
            data: {values: JSON.stringify([systemVal, channelVal])},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage;

        await handlePropertyValuesUpdated(serverUrl, msg);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredValues(database, 'system')).toHaveLength(1);
        expect(await getStoredValues(database, channelId)).toHaveLength(1);
    });

    describe('value shapes', () => {
        const channelId = 'channel-shapes';
        const otherGroupId = 'other_group';

        const valuesMessage = (values: Array<PropertyValue<unknown>>, data?: Record<string, string>) => ({
            event: 'property_values_updated',
            data: {values: JSON.stringify(values), object_type: 'channel', target_id: channelId, ...data},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage);

        const channelValue = (fieldId: string, value: unknown, overrides?: Partial<PropertyValue<string>>) => makeValue(fieldId, value as string, {
            id: `val-${fieldId}`,
            target_id: channelId,
            target_type: 'channel',
            ...overrides,
        });

        // What DeletePropertyValue broadcasts: no id, no delete_at, no value.
        const tombstone = (fieldId: string, overrides?: Partial<PropertyValue<string>>) => channelValue(fieldId, null, {id: '', ...overrides});

        beforeEach(async () => {
            await setAccessControlGroupId(serverUrl, groupId);
        });

        it('should leave the other values of the channel alone when one value is upserted', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({values: [channelValue('f1', 'a'), channelValue('f2', 'b')], prepareRecordsOnly: false});

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([channelValue('f1', 'a2', {update_at: 2000})]));

            const stored = await getStoredValues(database, channelId);
            expect(stored).toHaveLength(2);
            expect(stored.find((v) => v.fieldId === 'f1')?.value).toBe('a2');
            expect(stored.find((v) => v.fieldId === 'f2')?.value).toBe('b');
        });

        it('should remove the stored value for the same target, field and group when a tombstone arrives', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({
                values: [
                    channelValue('f1', 'a'),
                    channelValue('f2', 'b'),
                    channelValue('f1', 'other group', {id: 'val-f1-g2', group_id: otherGroupId}),
                ],
                prepareRecordsOnly: false,
            });

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([tombstone('f1')]));

            const stored = await getStoredValues(database, channelId);
            expect(stored.map((v) => v.id).sort()).toEqual(['val-f1-g2', 'val-f2']);
        });

        it('should not store a tombstone when no value exists for it', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([tombstone('f1')]));

            expect(await getStoredValues(database, channelId)).toHaveLength(0);
        });

        it('should not store a withheld value in our group and refetch the channel once, even with two withheld values', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([
                channelValue('f1', {withheld: true}),
                channelValue('f2', {withheld: true}),
            ]));

            expect(await getStoredValues(database, channelId)).toHaveLength(0);
            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledTimes(1);
            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledWith(serverUrl, channelId, true);
        });

        it('should remove a value stored by a fetch that was in flight when its tombstone arrived', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            // A channel fetch holds the lock while its request is out; its response, sent
            // before the delete, still carries the value.
            let respond: () => void = () => undefined;
            const responded = new Promise<void>((resolve) => {
                respond = resolve;
            });
            const fetchInFlight = EphemeralStore.runExclusive(channelAttributeWriteLockKey(serverUrl, channelId), async () => {
                await responded;
                await operator.handlePropertyValues({values: [channelValue('f1', 'a')], prepareRecordsOnly: false});
            });

            const lookup = jest.spyOn(propertyQueries, 'getPropertyValuesByTargetAndField');
            const handled = handlePropertyValuesUpdated(serverUrl, valuesMessage([tombstone('f1')]));

            // Let the handler run until it blocks: it must not look up stored rows while the fetch holds the lock.
            await new Promise(setImmediate);
            expect(lookup).not.toHaveBeenCalled();

            respond();
            await Promise.all([fetchInFlight, handled]);

            expect(lookup).toHaveBeenCalledTimes(1);
            expect(await getStoredValues(database, channelId)).toHaveLength(0);
            lookup.mockRestore();
        });

        it('should remove the stored value of a field that becomes withheld, then refetch the channel', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({values: [channelValue('f1', 'a'), channelValue('f2', 'b')], prepareRecordsOnly: false});

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([channelValue('f1', {withheld: true})]));

            const stored = await getStoredValues(database, channelId);
            expect(stored).toHaveLength(1);
            expect(stored[0].fieldId).toBe('f2');
            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledTimes(1);
        });

        it('should remove the stored system value that becomes withheld, then force the field fetch that restores the banner', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({values: [makeValue('banner', 'level-1')], prepareRecordsOnly: false});

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([makeValue('banner', {withheld: true} as unknown as string)], {object_type: 'system', target_id: 'system'}));

            expect(await getStoredValues(database, 'system')).toHaveLength(0);
            expect(fetchAccessControlAttributeFields).toHaveBeenCalledTimes(1);
            expect(fetchAccessControlAttributeFields).toHaveBeenCalledWith(serverUrl, true);
            expect(mockedFetchChannelAttributeValues).not.toHaveBeenCalled();
        });

        it('should neither store nor refetch a withheld value from another group', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([channelValue('f1', {withheld: true}, {group_id: otherGroupId})]));

            expect(await getStoredValues(database, channelId)).toHaveLength(0);
            expect(mockedFetchChannelAttributeValues).not.toHaveBeenCalled();
        });

        it('should apply both the upsert and the tombstone of a mixed list', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({values: [channelValue('f1', 'a')], prepareRecordsOnly: false});

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([channelValue('f2', 'b'), tombstone('f1')]));

            const stored = await getStoredValues(database, channelId);
            expect(stored).toHaveLength(1);
            expect(stored[0].fieldId).toBe('f2');
        });

        it('should store the upsert of a mixed list and refetch for its withheld value', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([channelValue('f1', 'a'), channelValue('f2', {withheld: true})]));

            const stored = await getStoredValues(database, channelId);
            expect(stored).toHaveLength(1);
            expect(stored[0].fieldId).toBe('f1');
            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledTimes(1);
        });
    });

    describe('post values', () => {
        const postId = 'post-values';
        const otherGroupId = 'other_group';

        const valuesMessage = (values: Array<PropertyValue<unknown>>, data?: Record<string, string>) => ({
            event: 'property_values_updated',
            data: {values: JSON.stringify(values), object_type: 'post', target_id: postId, ...data},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage);

        const postValue = (fieldId: string, value: unknown, overrides?: Partial<PropertyValue<string>>) => makeValue(fieldId, value as string, {
            id: `val-${fieldId}`,
            target_id: postId,
            target_type: 'post',
            ...overrides,
        });

        beforeEach(async () => {
            await setAccessControlGroupId(serverUrl, groupId);
        });

        it('should store an upserted post value and mark the post as touched', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            const before = Date.now();

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([postValue('f1', 'a')]));

            const stored = await getStoredValues(database, postId);
            expect(stored).toHaveLength(1);
            expect(stored[0].value).toBe('a');
            expect(EphemeralStore.getPostAttributeValuesTouchedAt(serverUrl, postId)).toBeGreaterThanOrEqual(before);
            expect(EphemeralStore.getPostAttributeValuesTouchedAt(serverUrl, 'another-post')).toBe(0);
        });

        it('should not write while a fetch of the same post holds its lock', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            let release: () => void = () => undefined;
            const released = new Promise<void>((resolve) => {
                release = resolve;
            });
            const fetchInFlight = EphemeralStore.runExclusive(postAttributeWriteLockKey(serverUrl, postId), () => released);

            const handled = handlePropertyValuesUpdated(serverUrl, valuesMessage([postValue('f1', 'a')]));
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(await getStoredValues(database, postId)).toHaveLength(0);

            release();
            await Promise.all([fetchInFlight, handled]);
            expect(await getStoredValues(database, postId)).toHaveLength(1);
        });

        it('should remove the stored post value of a tombstone and mark the post as touched', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({
                values: [
                    postValue('f1', 'a'),
                    postValue('f2', 'b'),
                    postValue('f1', 'other group', {id: 'val-f1-g2', group_id: otherGroupId}),
                ],
                prepareRecordsOnly: false,
            });

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([postValue('f1', null, {id: ''})]));

            const stored = await getStoredValues(database, postId);
            expect(stored.map((v) => v.id).sort()).toEqual(['val-f1-g2', 'val-f2']);
            expect(EphemeralStore.getPostAttributeValuesTouchedAt(serverUrl, postId)).toBeGreaterThan(0);
        });

        it('should mark every post whose value is removed when a field is cleared', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({
                values: [
                    postValue('f1', 'a'),
                    postValue('f1', 'b', {id: 'val-f1-p2', target_id: 'post-values-2'}),
                    postValue('f2', 'c'),
                ],
                prepareRecordsOnly: false,
            });

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([], {field_id: 'f1', target_id: ''}));

            const stored = await getStoredValues(database, postId);
            expect(stored.map((v) => v.id)).toEqual(['val-f2']);
            expect(await getStoredValues(database, 'post-values-2')).toHaveLength(0);
            expect(EphemeralStore.getPostAttributeValuesTouchedAt(serverUrl, postId)).toBeGreaterThan(0);
            expect(EphemeralStore.getPostAttributeValuesTouchedAt(serverUrl, 'post-values-2')).toBeGreaterThan(0);
        });

        it('should mark the field cleared even when no value of it is stored', async () => {
            const before = Date.now();

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([], {field_id: 'never-stored', target_id: ''}));

            expect(EphemeralStore.getPropertyFieldValuesClearedAt(serverUrl, 'never-stored')).toBeGreaterThanOrEqual(before);
        });

        it('should remove a value of the cleared field that another write stored after the clear looked up', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            const lookup = propertyQueries.getPropertyValuesByFieldId;
            jest.spyOn(propertyQueries, 'getPropertyValuesByFieldId').mockImplementationOnce(async (db, fieldId) => {
                const found = await lookup(db, fieldId);

                // A post fetch that holds no lock of this clear stores the value right after the lookup.
                await operator.handlePropertyValues({values: [postValue('f1', 'late')], prepareRecordsOnly: false});
                return found;
            });

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([], {field_id: 'f1', target_id: ''}));

            expect(await getStoredValues(database, postId)).toHaveLength(0);
        });

        it('should refetch the post, and delete nothing locally, when every value of a post is cleared', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({values: [postValue('f1', 'a')], prepareRecordsOnly: false});

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([]));

            expect(mockedFetchPostAttributeValues).toHaveBeenCalledTimes(1);
            expect(mockedFetchPostAttributeValues).toHaveBeenCalledWith(serverUrl, postId);
            expect(mockedFetchChannelAttributeValues).not.toHaveBeenCalled();
            expect(await getStoredValues(database, postId)).toHaveLength(1);
            expect(EphemeralStore.getPostAttributeValuesTouchedAt(serverUrl, postId)).toBeGreaterThan(0);
        });

        it('should not store a withheld post value in our group, and refetch the post once', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([
                postValue('f1', {withheld: true}),
                postValue('f2', {withheld: true}),
            ]));

            expect(await getStoredValues(database, postId)).toHaveLength(0);
            expect(mockedFetchPostAttributeValues).toHaveBeenCalledTimes(1);
            expect(mockedFetchPostAttributeValues).toHaveBeenCalledWith(serverUrl, postId);
            expect(mockedFetchChannelAttributeValues).not.toHaveBeenCalled();
        });

        it('should neither store nor refetch a withheld post value from another group', async () => {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

            await handlePropertyValuesUpdated(serverUrl, valuesMessage([postValue('f1', {withheld: true}, {group_id: otherGroupId})]));

            expect(await getStoredValues(database, postId)).toHaveLength(0);
            expect(mockedFetchPostAttributeValues).not.toHaveBeenCalled();
        });
    });

    describe('pruning', () => {
        const channelId = 'channel-prune';

        // The group this feature owns, published the way the field fetch would.
        const ownedGroupId = 'access_control_group';

        const ownedValue = makeValue('owned-field', 'opt-1', {
            id: 'val-owned',
            target_id: channelId,
            target_type: 'channel',
            group_id: ownedGroupId,
        });

        // Another feature's per-channel value on the same channel. Managed channel
        // categories stores these in the same table.
        const foreignValue = makeValue('foreign-field', 'category', {
            id: 'val-foreign',
            target_id: channelId,
            target_type: 'channel',
            group_id: 'managed_channel_categories',
        });

        const clearedMessage = (data: Record<string, string>) => ({
            event: 'property_values_updated',
            data: {values: '[]', object_type: 'channel', ...data},
            broadcast: {},
            seq: 1,
        } as WebSocketMessage);

        beforeEach(async () => {
            const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyValues({values: [ownedValue, foreignValue], prepareRecordsOnly: false});
            await setAccessControlGroupId(serverUrl, ownedGroupId);
        });

        it('should trigger a forced, group-scoped reconciliation instead of pruning locally when a target is cleared', async () => {
            await handlePropertyValuesUpdated(serverUrl, clearedMessage({target_id: channelId}));

            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledWith(serverUrl, channelId, true);

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getStoredValues(database, channelId)).toHaveLength(2);
        });

        it('should not trigger reconciliation when a non-channel target is cleared', async () => {
            await handlePropertyValuesUpdated(serverUrl, clearedMessage({target_id: 'user-id', object_type: 'user'}));

            expect(mockedFetchChannelAttributeValues).not.toHaveBeenCalled();
            expect(fetchAccessControlAttributeFields).not.toHaveBeenCalled();

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getStoredValues(database, channelId)).toHaveLength(2);
        });

        it('should force the field fetch, which carries the system values, when the system target is cleared', async () => {
            await handlePropertyValuesUpdated(serverUrl, clearedMessage({target_id: 'system', object_type: 'system'}));

            expect(fetchAccessControlAttributeFields).toHaveBeenCalledTimes(1);
            expect(fetchAccessControlAttributeFields).toHaveBeenCalledWith(serverUrl, true);
            expect(mockedFetchChannelAttributeValues).not.toHaveBeenCalled();
        });

        it('should still trigger reconciliation when the group id is not known yet', async () => {
            await setAccessControlGroupId(serverUrl, '');

            await handlePropertyValuesUpdated(serverUrl, clearedMessage({target_id: channelId}));

            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledWith(serverUrl, channelId, true);
        });

        it('should prune every value of a field when that field is cleared', async () => {
            await handlePropertyValuesUpdated(serverUrl, clearedMessage({field_id: 'owned-field'}));

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            const remaining = await getStoredValues(database, channelId);
            expect(remaining).toHaveLength(1);
            expect(remaining[0].id).toBe('val-foreign');
        });

        it('should not prune when a non-empty list arrives, since it is only the changed values', async () => {
            const msg = {
                event: 'property_values_updated',
                data: {target_id: channelId, values: JSON.stringify([{...ownedValue, value: 'opt-2'}])},
                broadcast: {},
                seq: 1,
            } as WebSocketMessage;

            await handlePropertyValuesUpdated(serverUrl, msg);

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getStoredValues(database, channelId)).toHaveLength(2);
        });

        it('should prune nothing when an empty list carries no target or field', async () => {
            await handlePropertyValuesUpdated(serverUrl, clearedMessage({}));

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getStoredValues(database, channelId)).toHaveLength(2);
        });

        it('should scope reconciliation to the event\'s own target and leave other channels alone', async () => {
            const otherTarget = 'channel-no-attributes';
            await handlePropertyValuesUpdated(serverUrl, clearedMessage({target_id: otherTarget}));

            expect(mockedFetchChannelAttributeValues).toHaveBeenCalledWith(serverUrl, otherTarget, true);

            // The original channel's values must be completely untouched.
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getStoredValues(database, channelId)).toHaveLength(2);
        });
    });
});
