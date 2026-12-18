// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q, type Database} from '@nozbe/watermelondb';
import {DeviceEventEmitter} from 'react-native';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {Events, License} from '@constants';
import {CLASSIFICATIONS_GROUP_NAME, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID} from '@constants/classification';
import {MM_TABLES, SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {getAccessControlGroupId} from '@queries/servers/properties';
import {getConfigValue} from '@queries/servers/system';
import EphemeralStore from '@store/ephemeral_store';

import {channelAttributeWriteLockKey} from './channel_attributes';
import {accessControlWriteLockKey, fetchAccessControlAttributeFields, fetchChannelAttributeValues, refreshChannelAttributeData} from './classification';

import type {PropertyFieldModel, PropertyValueModel} from '@database/models/server';

const {PROPERTY_FIELD, PROPERTY_VALUE} = MM_TABLES.SERVER;

jest.mock('@queries/servers/system', () => ({
    ...jest.requireActual('@queries/servers/system'),
    getConfigValue: jest.fn(),
}));

const mockedGetConfigValue = jest.mocked(getConfigValue);

// Keyed rather than ordered. The action reads two feature flags and the server
// version, and an ordered queue of one-shot values silently mis-answers the
// moment the number or order of reads changes.
type TestConfig = Partial<Record<'FeatureFlagClassificationMarkings' | 'FeatureFlagChannelAttributes' | 'FeatureFlagPostAttributes' | 'BuildEnterpriseReady' | 'Version', string>>;

const setConfig = (config: TestConfig) => {
    mockedGetConfigValue.mockImplementation((_database, key) => Promise.resolve(config[key as keyof TestConfig]));
};

const serverUrl = 'classification.test.com';

const systemField: PropertyField = {
    id: 'system-field-id',
    group_id: CLASSIFICATIONS_GROUP_NAME,
    name: 'classification',
    type: 'select',
    object_type: 'system',
    target_type: 'system',
    target_id: '',
    delete_at: 0,
    create_at: 1000,
    update_at: 1000,
    attrs: {
        actions: ['display_banner_top'],
        options: [
            {id: 'opt-top-secret', name: 'TOP SECRET', color: '#FCE83A'},
            {id: 'opt-secret', name: 'SECRET', color: '#FF0000'},
        ],
    },
};

const channelField: PropertyField = {
    id: 'channel-field-id',
    group_id: CLASSIFICATIONS_GROUP_NAME,
    name: 'classification',
    type: 'select',
    object_type: 'channel',
    target_type: 'system',
    target_id: '',
    delete_at: 0,
    create_at: 1000,
    update_at: 1000,
    attrs: {
        options: [
            {id: 'opt-top-secret', name: 'TOP SECRET', color: '#FCE83A'},
            {id: 'opt-secret', name: 'SECRET', color: '#FF0000'},
        ],
    },
};

const systemValue: PropertyValue<string> = {
    id: 'val-1',
    target_id: 'system',
    target_type: 'system',
    group_id: CLASSIFICATIONS_GROUP_NAME,
    field_id: 'system-field-id',
    value: 'opt-top-secret',
    create_at: 1000,
    update_at: 1000,
    delete_at: 0,
};

const mockClient = {
    getPropertyFields: jest.fn(),
    searchPropertyFields: jest.fn(),
    getSystemPropertyValues: jest.fn(),
    getPropertyValues: jest.fn(),
};

const queryFieldsByGroup = (database: Database, groupId: string) =>
    database.get<PropertyFieldModel>(PROPERTY_FIELD).query(Q.where('group_id', groupId)).fetch();

const getStoredFields = async (database: Database) => {
    const records = await queryFieldsByGroup(database, CLASSIFICATIONS_GROUP_NAME);
    return records.map((r) => r.id).sort();
};

const getStoredValues = async (database: Database, targetId: string) => {
    const records = await database.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('target_id', targetId)).fetch();
    return records;
};

beforeAll(() => {
    // @ts-expect-error mock client
    NetworkManager.getClient = () => mockClient;
});

beforeEach(async () => {
    await DatabaseManager.init([serverUrl]);
    jest.clearAllMocks();
    setConfig({});
    EphemeralStore.clearClassificationCache(serverUrl);
    EphemeralStore.clearChannelAttributeValuesSynced(serverUrl);
});

afterEach(async () => {
    jest.restoreAllMocks();
    await DatabaseManager.destroyServerDatabase(serverUrl);
});

describe('fetchAccessControlAttributeFields', () => {
    it('should do nothing when feature flag is not true', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'false'});

        const result = await fetchAccessControlAttributeFields(serverUrl);

        expect(result).toEqual({});
        expect(mockClient.getPropertyFields).not.toHaveBeenCalled();
        expect(EphemeralStore.shouldFetchClassificationBanner(serverUrl)).toBe(true);
    });

    it('should clear stale classification data when feature flag is turned off', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [systemField], prepareRecordsOnly: false});
        await operator.handlePropertyValues({values: [systemValue], prepareRecordsOnly: false});

        setConfig({FeatureFlagClassificationMarkings: 'false'});
        await fetchAccessControlAttributeFields(serverUrl);

        expect(await getStoredFields(database)).toHaveLength(0);
        expect(await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID)).toHaveLength(0);
        expect(EphemeralStore.shouldFetchClassificationBanner(serverUrl)).toBe(true);
    });

    it('should refetch after a flag is turned back on because a disabled fetch is not cached', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'false'});
        await fetchAccessControlAttributeFields(serverUrl);
        expect(mockClient.getPropertyFields).not.toHaveBeenCalled();

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        expect(mockClient.getPropertyFields).toHaveBeenCalled();
    });

    it('should clear stale classification data when API returns zero fields', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [systemField], prepareRecordsOnly: false});
        await operator.handlePropertyValues({values: [systemValue], prepareRecordsOnly: false});

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);

        await fetchAccessControlAttributeFields(serverUrl);

        expect(await getStoredFields(database)).toHaveLength(0);
        expect(await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID)).toHaveLength(0);
    });

    it('should persist fields and values to DB on happy path', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        const result = await fetchAccessControlAttributeFields(serverUrl);

        expect(result).toEqual({});

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toEqual(['channel-field-id', 'system-field-id']);
        const values = await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID);
        expect(values).toHaveLength(1);
        expect(values[0].value).toBe('opt-top-secret');
    });

    it('should persist system field when channel field is missing', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        const result = await fetchAccessControlAttributeFields(serverUrl);
        expect(result).toEqual({});

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toEqual(['system-field-id']);
    });

    it('should return early when no fields are returned by the API', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);

        const result = await fetchAccessControlAttributeFields(serverUrl);

        expect(result).toEqual({});

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toHaveLength(0);
    });

    it('should exclude soft-deleted fields from the stored set', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        const deletedSystem = {...systemField, delete_at: 5000};
        mockClient.getPropertyFields.mockResolvedValueOnce([deletedSystem]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([]);

        const result = await fetchAccessControlAttributeFields(serverUrl);
        expect(result).toEqual({});

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toEqual(['channel-field-id']);
    });

    it('should return early when fields have mismatched group_ids', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        const differentGroupField = {...channelField, group_id: 'other_group'};
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([differentGroupField]);

        const result = await fetchAccessControlAttributeFields(serverUrl);
        expect(result.error).toBeDefined();

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toHaveLength(0);
    });

    it('should back off non-forced retries after a malformed response, but allow a forced retry', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        const differentGroupField = {...channelField, group_id: 'other_group'};
        mockClient.getPropertyFields.
            mockResolvedValueOnce([systemField]).
            mockResolvedValueOnce([differentGroupField]);

        await fetchAccessControlAttributeFields(serverUrl);
        expect(mockClient.getPropertyFields).toHaveBeenCalledTimes(2);

        await fetchAccessControlAttributeFields(serverUrl);
        expect(mockClient.getPropertyFields).toHaveBeenCalledTimes(2);

        mockClient.getPropertyFields.
            mockResolvedValueOnce([systemField]).
            mockResolvedValueOnce([channelField]);
        await fetchAccessControlAttributeFields(serverUrl, true);
        expect(mockClient.getPropertyFields).toHaveBeenCalledTimes(4);
    });

    it('should return error when network client throws', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        const networkError = new Error('network failure');
        mockClient.getPropertyFields.mockRejectedValueOnce(networkError);

        const result = await fetchAccessControlAttributeFields(serverUrl);

        expect(result).toEqual({error: networkError});
    });

    it('should not write to DB when network client throws', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockRejectedValueOnce(new Error('network failure'));

        await fetchAccessControlAttributeFields(serverUrl);

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        expect(await getStoredFields(database)).toHaveLength(0);
    });

    it('should remove a previously persisted field the API no longer returns', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [systemField, channelField], prepareRecordsOnly: false});

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        expect(await getStoredFields(database)).toEqual(['system-field-id']);
    });

    it('should remove soft-deleted fields from DB even when they were previously persisted', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [systemField, channelField], prepareRecordsOnly: false});

        const deletedChannel = {...channelField, delete_at: 5000};
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([deletedChannel]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([]);

        await fetchAccessControlAttributeFields(serverUrl);

        expect(await getStoredFields(database)).toEqual(['system-field-id']);
    });

    it('should leave fields from other groups untouched', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const otherGroupField = {...systemField, id: 'other-field', group_id: 'other_group', name: 'some_field'};
        await operator.handlePropertyFields({fields: [otherGroupField], prepareRecordsOnly: false});

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        expect(await getStoredFields(database)).toEqual(['system-field-id']);
        const otherGroup = await queryFieldsByGroup(database, 'other_group');
        expect(otherGroup).toHaveLength(1);
    });

    it('should not delete a user/session field in the same group that this request never fetched', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

        const userField = {...systemField, id: 'user-field-id', object_type: 'user' as PropertyFieldObjectType, name: 'assignee'};
        await operator.handlePropertyFields({fields: [userField], prepareRecordsOnly: false});
        await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        const survivors = await queryFieldsByGroup(database, CLASSIFICATIONS_GROUP_NAME);
        expect(survivors.map((r) => r.id).sort()).toEqual(['system-field-id', 'user-field-id']);
    });

    it('should not delete a user/session field\'s values when the field itself survives the prune', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

        const userField = {...systemField, id: 'user-field-id', object_type: 'user' as PropertyFieldObjectType, name: 'assignee'};
        await operator.handlePropertyFields({fields: [userField], prepareRecordsOnly: false});
        await operator.handlePropertyValues({
            values: [{...systemValue, id: 'user-value-id', field_id: 'user-field-id', target_id: 'channel-1', target_type: 'channel'}],
            prepareRecordsOnly: false,
        });
        await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        const values = await getStoredValues(database, 'channel-1');
        expect(values.map((v) => v.id)).toEqual(['user-value-id']);
    });

    it('should not prune another group\'s value for the system target', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const foreignValue = {...systemValue, id: 'foreign-system-value', group_id: 'other_group'};
        await operator.handlePropertyValues({values: [foreignValue], prepareRecordsOnly: false});

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        const values = await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID);
        expect(values.map((value) => value.id).sort()).toEqual(['foreign-system-value', 'val-1']);
    });

    it('should leave same-group user fields untouched', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const userField: PropertyField = {
            ...systemField,
            id: 'user-field-id',
            name: 'title',
            object_type: 'user',
        };
        await operator.handlePropertyFields({fields: [systemField, channelField, userField], prepareRecordsOnly: false});

        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);

        expect(await getStoredFields(database)).toEqual(['system-field-id', 'user-field-id']);
    });

    it('should skip the request when cached and not forced', async () => {
        EphemeralStore.setClassificationBannerFetched(serverUrl);

        const result = await fetchAccessControlAttributeFields(serverUrl);

        expect(result).toEqual({});
        expect(mockedGetConfigValue).not.toHaveBeenCalled();
        expect(mockClient.getPropertyFields).not.toHaveBeenCalled();
        expect(mockClient.searchPropertyFields).not.toHaveBeenCalled();
    });

    it('should bypass the cache when forced', async () => {
        EphemeralStore.setClassificationBannerFetched(serverUrl);
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl, true);

        expect(mockClient.getPropertyFields).toHaveBeenCalled();
    });

    it('should hold the access-control lock while the field request is in flight', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true', Version: '11.10.0'});
        let resolveFields: (fields: PropertyField[]) => void = () => {};
        let markFetchStarted: () => void = () => {};
        const fetchStarted = new Promise<void>((resolve) => {
            markFetchStarted = resolve;
        });
        mockClient.searchPropertyFields.mockImplementationOnce(() => {
            markFetchStarted();
            return new Promise((resolve) => {
                resolveFields = resolve;
            });
        });
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        const fetchPromise = fetchAccessControlAttributeFields(serverUrl);
        await fetchStarted;
        const queuedWrite = jest.fn().mockResolvedValue(undefined);
        const writePromise = EphemeralStore.runExclusive(accessControlWriteLockKey(serverUrl), queuedWrite);
        await Promise.resolve();

        expect(queuedWrite).not.toHaveBeenCalled();

        resolveFields([systemField]);
        await Promise.all([fetchPromise, writePromise]);
        expect(queuedWrite).toHaveBeenCalledTimes(1);
    });

    it('should return error and not cache when batch write fails', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const dbError = new Error('disk full');
        jest.spyOn(operator.database, 'write').mockRejectedValueOnce(dbError);

        const result = await fetchAccessControlAttributeFields(serverUrl);

        expect(result).toEqual({error: dbError});
        expect(EphemeralStore.shouldFetchClassificationBanner(serverUrl)).toBe(true);
    });

    it('should retry on a subsequent unforced call after a batch write failure', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.
            mockResolvedValueOnce([systemField]).
            mockResolvedValueOnce([channelField]).
            mockResolvedValueOnce([systemField]).
            mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.
            mockResolvedValueOnce([systemValue]).
            mockResolvedValueOnce([systemValue]);

        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        jest.spyOn(operator.database, 'write').mockRejectedValueOnce(new Error('disk full'));

        const firstResult = await fetchAccessControlAttributeFields(serverUrl);
        expect(firstResult.error).toBeInstanceOf(Error);

        const retryResult = await fetchAccessControlAttributeFields(serverUrl);

        expect(retryResult).toEqual({});
        expect(mockClient.getPropertyFields).toHaveBeenCalledTimes(4);
    });

    it('should emit database corruption event and propagate when propagateError is true', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const corruptionError = new Error('database disk image is malformed');

        // Force the underlying DB write to throw a corruption error.
        jest.spyOn(operator.database, 'write').mockRejectedValueOnce(corruptionError);

        const emitSpy = jest.spyOn(DeviceEventEmitter, 'emit');

        // Use a non-empty model list so batchRecords actually calls write().
        // A plain object satisfies the call — we only care about the error path.
        await expect(
            operator.batchRecords([{} as never], 'corruption-test', true),
        ).rejects.toThrow('database disk image is malformed');

        expect(emitSpy).toHaveBeenCalledWith(
            Events.DATABASE_CORRUPTION_DETECTED,
            expect.objectContaining({source: 'corruption-test'}),
        );
    });

    it('should cache on success so a subsequent unforced call is skipped', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchAccessControlAttributeFields(serverUrl);
        await fetchAccessControlAttributeFields(serverUrl);

        // Two requests on the first call (system and channel fields); the second
        // call is answered from the cache without touching the network.
        expect(mockClient.getPropertyFields).toHaveBeenCalledTimes(2);
    });

    it('should not cache on error so a subsequent unforced call retries', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true'});

        // First invocation: two parallel requests (system + channel fields), first rejects.
        mockClient.getPropertyFields.mockRejectedValueOnce(new Error('network failure'));
        mockClient.getPropertyFields.mockResolvedValueOnce([]);

        // Second invocation (the retry): both requests succeed with an empty list.
        mockClient.getPropertyFields.mockResolvedValueOnce([]);
        mockClient.getPropertyFields.mockResolvedValueOnce([]);

        await fetchAccessControlAttributeFields(serverUrl);

        // The failure must not have stamped the cache, so an unforced retry makes a second pair of network requests.
        await fetchAccessControlAttributeFields(serverUrl);

        // Four requests total: two for the failing call (Promise.all initiates both), two for the retry.
        expect(mockClient.getPropertyFields).toHaveBeenCalledTimes(4);
        expect(mockedGetConfigValue).toHaveBeenCalledWith(expect.anything(), 'FeatureFlagClassificationMarkings');
        expect(mockedGetConfigValue).toHaveBeenCalledWith(expect.anything(), 'FeatureFlagChannelAttributes');
    });

    describe('when the server supports the fields search endpoint', () => {
        it('should fetch all fields with a single search request', async () => {
            setConfig({FeatureFlagClassificationMarkings: 'true', Version: '11.10.0'});
            mockClient.searchPropertyFields.mockResolvedValueOnce([systemField, channelField]);
            mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

            const result = await fetchAccessControlAttributeFields(serverUrl);

            expect(result).toEqual({});
            expect(mockClient.searchPropertyFields).toHaveBeenCalledTimes(1);
            expect(mockClient.searchPropertyFields).toHaveBeenCalledWith(CLASSIFICATIONS_GROUP_NAME, {
                object_types: ['system', 'channel'],
                target_type: 'system',
                target_id: '',
            });
            expect(mockClient.getPropertyFields).not.toHaveBeenCalled();

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getStoredFields(database)).toEqual(['channel-field-id', 'system-field-id']);
            const values = await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID);
            expect(values).toHaveLength(1);
            expect(values[0].value).toBe('opt-top-secret');
        });

        it('should search for the system and channel fields when only ChannelAttributes is on', async () => {
            setConfig({FeatureFlagChannelAttributes: 'true', Version: '11.10.0'});
            mockClient.searchPropertyFields.mockResolvedValueOnce([systemField, channelField]);
            mockClient.getSystemPropertyValues.mockResolvedValueOnce([]);

            await fetchAccessControlAttributeFields(serverUrl);

            expect(mockClient.searchPropertyFields).toHaveBeenCalledWith(CLASSIFICATIONS_GROUP_NAME, expect.objectContaining({
                object_types: ['system', 'channel'],
            }));
            expect(mockClient.getSystemPropertyValues).toHaveBeenCalledTimes(1);
        });

        it('should remove the fields and clear the group id when every flag is off', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyFields({fields: [systemField, channelField], prepareRecordsOnly: false});
            await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

            setConfig({FeatureFlagClassificationMarkings: 'false', FeatureFlagChannelAttributes: 'false', Version: '11.10.0'});
            await fetchAccessControlAttributeFields(serverUrl);

            expect(mockClient.searchPropertyFields).not.toHaveBeenCalled();
            expect(await getStoredFields(database)).toHaveLength(0);
            expect(await getAccessControlGroupId(database)).toBe('');
        });

        describe('post attributes', () => {
            const postField: PropertyField = {...channelField, id: 'post-field-id', name: 'status', object_type: 'post'};

            const enablePostAttributes = async () => {
                const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
                await operator.handleSystem({
                    systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: License.SKU_SHORT_NAME.EnterpriseAdvanced}}],
                    prepareRecordsOnly: false,
                });
            };

            it('should search for the post fields as well when PostAttributes is on with ChannelAttributes', async () => {
                await enablePostAttributes();
                setConfig({FeatureFlagChannelAttributes: 'true', FeatureFlagPostAttributes: 'true', BuildEnterpriseReady: 'true', Version: '12.3.0'});
                mockClient.searchPropertyFields.mockResolvedValueOnce([systemField, channelField, postField]);
                mockClient.getSystemPropertyValues.mockResolvedValueOnce([]);

                await fetchAccessControlAttributeFields(serverUrl);

                expect(mockClient.searchPropertyFields).toHaveBeenCalledWith(CLASSIFICATIONS_GROUP_NAME, expect.objectContaining({
                    object_types: ['system', 'channel', 'post'],
                }));
                const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
                expect(await getStoredFields(database)).toEqual(['channel-field-id', 'post-field-id', 'system-field-id']);
            });

            it('should store the group id, fetch no system values and remove the system and channel fields when only PostAttributes is on', async () => {
                await enablePostAttributes();
                const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
                await operator.handlePropertyFields({fields: [systemField, channelField], prepareRecordsOnly: false});
                await setAccessControlGroupId(serverUrl, '');

                setConfig({FeatureFlagPostAttributes: 'true', BuildEnterpriseReady: 'true', Version: '12.3.0'});
                mockClient.searchPropertyFields.mockResolvedValueOnce([postField]);
                await fetchAccessControlAttributeFields(serverUrl);

                expect(mockClient.searchPropertyFields).toHaveBeenCalledWith(CLASSIFICATIONS_GROUP_NAME, expect.objectContaining({object_types: ['post']}));
                expect(mockClient.getSystemPropertyValues).not.toHaveBeenCalled();
                expect(await getStoredFields(database)).toEqual(['post-field-id']);
                expect(await getAccessControlGroupId(database)).toBe(CLASSIFICATIONS_GROUP_NAME);
            });

            it('should remove the stored post fields, and keep the group id, when PostAttributes is turned off while ChannelAttributes stays on', async () => {
                const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
                await operator.handlePropertyFields({fields: [systemField, channelField, postField], prepareRecordsOnly: false});
                await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

                setConfig({FeatureFlagChannelAttributes: 'true', FeatureFlagPostAttributes: 'false', Version: '12.3.0'});
                mockClient.searchPropertyFields.mockResolvedValueOnce([systemField, channelField]);
                mockClient.getSystemPropertyValues.mockResolvedValueOnce([]);
                await fetchAccessControlAttributeFields(serverUrl);

                expect(mockClient.searchPropertyFields).toHaveBeenCalledWith(CLASSIFICATIONS_GROUP_NAME, expect.objectContaining({object_types: ['system', 'channel']}));
                expect(await getStoredFields(database)).toEqual(['channel-field-id', 'system-field-id']);
                expect(await getAccessControlGroupId(database)).toBe(CLASSIFICATIONS_GROUP_NAME);
            });

            it('should remove the post fields and clear the group id when every flag is off', async () => {
                const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
                await operator.handlePropertyFields({fields: [postField], prepareRecordsOnly: false});
                await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

                setConfig({Version: '12.3.0'});
                await fetchAccessControlAttributeFields(serverUrl);

                expect(await getStoredFields(database)).toEqual([]);
                expect(await getAccessControlGroupId(database)).toBe('');
            });
        });

        it('should store the group id when the fields are fetched', async () => {
            setConfig({FeatureFlagChannelAttributes: 'true', Version: '11.10.0'});
            mockClient.searchPropertyFields.mockResolvedValueOnce([systemField, channelField]);
            mockClient.getSystemPropertyValues.mockResolvedValueOnce([]);

            await fetchAccessControlAttributeFields(serverUrl);

            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            expect(await getAccessControlGroupId(database)).toBe(CLASSIFICATIONS_GROUP_NAME);
        });

        it('should keep the group id when a feature is on but the search returns no fields', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyFields({fields: [systemField], prepareRecordsOnly: false});
            await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

            setConfig({FeatureFlagChannelAttributes: 'true', Version: '11.10.0'});
            mockClient.searchPropertyFields.mockResolvedValueOnce([]);
            await fetchAccessControlAttributeFields(serverUrl);

            expect(await getStoredFields(database)).toHaveLength(0);
            expect(await getAccessControlGroupId(database)).toBe(CLASSIFICATIONS_GROUP_NAME);
        });

        it('should clear stale data when the search returns no fields', async () => {
            const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            await operator.handlePropertyFields({fields: [systemField], prepareRecordsOnly: false});
            await operator.handlePropertyValues({values: [systemValue], prepareRecordsOnly: false});

            setConfig({FeatureFlagClassificationMarkings: 'true', Version: '11.10.0'});
            mockClient.searchPropertyFields.mockResolvedValueOnce([]);

            await fetchAccessControlAttributeFields(serverUrl);

            expect(mockClient.getPropertyFields).not.toHaveBeenCalled();
            expect(await getStoredFields(database)).toHaveLength(0);
            expect(await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID)).toHaveLength(0);
        });
    });
});

describe('batchRecords default behavior (non-throwing)', () => {
    it('should not throw when propagateError is not set, even if the write fails', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

        const writeSpy = jest.spyOn(operator.database, 'write').mockRejectedValueOnce(new Error('write error'));

        await expect(operator.batchRecords([{} as never], 'test-description')).resolves.toBeUndefined();
        expect(writeSpy).toHaveBeenCalledTimes(1);
    });
});

describe('fetchChannelAttributeValues', () => {
    const channelId = 'channel-123';

    const channelValue: PropertyValue<string> = {
        id: 'cv-1',
        target_id: channelId,
        target_type: 'channel',
        group_id: CLASSIFICATIONS_GROUP_NAME,
        field_id: 'channel-field-id',
        value: 'opt-secret',
        create_at: 1000,
        update_at: 1000,
        delete_at: 0,
    };

    it('should do nothing when feature flag is not true', async () => {
        setConfig({FeatureFlagChannelAttributes: 'false'});

        const result = await fetchChannelAttributeValues(serverUrl, channelId);

        expect(result).toEqual({});
        expect(mockClient.getPropertyValues).not.toHaveBeenCalled();
    });

    it('should persist channel values to DB on happy path', async () => {
        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([channelValue]);

        const result = await fetchChannelAttributeValues(serverUrl, channelId);
        expect(result).toEqual({});

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const values = await getStoredValues(database, channelId);
        expect(values).toHaveLength(1);
        expect(values[0].value).toBe('opt-secret');
    });

    it('should hold the channel write lock while the REST request is in flight', async () => {
        setConfig({FeatureFlagChannelAttributes: 'true'});
        let resolveFetch: (values: Array<PropertyValue<string>>) => void = () => {};
        let markFetchStarted: () => void = () => {};
        const fetchStarted = new Promise<void>((resolve) => {
            markFetchStarted = resolve;
        });
        mockClient.getPropertyValues.mockImplementationOnce(() => {
            markFetchStarted();
            return new Promise((resolve) => {
                resolveFetch = resolve;
            });
        });

        const fetchPromise = fetchChannelAttributeValues(serverUrl, channelId);
        await fetchStarted;
        const queuedWrite = jest.fn().mockResolvedValue(undefined);
        const writePromise = EphemeralStore.runExclusive(channelAttributeWriteLockKey(serverUrl, channelId), queuedWrite);
        await Promise.resolve();

        expect(queuedWrite).not.toHaveBeenCalled();

        resolveFetch([channelValue]);
        await Promise.all([fetchPromise, writePromise]);
        expect(queuedWrite).toHaveBeenCalledTimes(1);
    });

    it('should deduplicate concurrent non-forced fetches for the same channel', async () => {
        setConfig({FeatureFlagChannelAttributes: 'true'});
        let resolveFetch: (values: Array<PropertyValue<string>>) => void = () => {};
        let markFetchStarted: () => void = () => {};
        const fetchStarted = new Promise<void>((resolve) => {
            markFetchStarted = resolve;
        });
        mockClient.getPropertyValues.mockImplementationOnce(() => {
            markFetchStarted();
            return new Promise((resolve) => {
                resolveFetch = resolve;
            });
        });

        const first = fetchChannelAttributeValues(serverUrl, channelId);
        const second = fetchChannelAttributeValues(serverUrl, channelId);
        await fetchStarted;
        resolveFetch([channelValue]);

        await Promise.all([first, second]);
        expect(mockClient.getPropertyValues).toHaveBeenCalledTimes(1);
    });

    it('should clear existing channel values when API returns none', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyValues({values: [channelValue], prepareRecordsOnly: false});

        // The group-scoped prune only fires when the group id is known.
        await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([]);

        const result = await fetchChannelAttributeValues(serverUrl, channelId);
        expect(result).toEqual({});

        expect(await getStoredValues(database, channelId)).toHaveLength(0);
    });

    it('should keep another group\'s values on the channel when pruning', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const foreignValue = {...channelValue, id: 'cv-foreign', group_id: 'other_group'};
        await operator.handlePropertyValues({values: [channelValue, foreignValue], prepareRecordsOnly: false});
        await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([]);

        await fetchChannelAttributeValues(serverUrl, channelId);

        const values = await getStoredValues(database, channelId);
        expect(values.map((v) => v.id)).toEqual(['cv-foreign']);
    });

    it('should not prune anything while the group id is unknown', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyValues({values: [channelValue], prepareRecordsOnly: false});

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([{...channelValue, id: 'cv-2'}]);

        await fetchChannelAttributeValues(serverUrl, channelId);

        const values = await getStoredValues(database, channelId);
        expect(values.map((v) => v.id).sort()).toEqual(['cv-1', 'cv-2']);
    });

    it('should return error when network client throws', async () => {
        setConfig({FeatureFlagChannelAttributes: 'true'});
        const networkError = new Error('network failure');
        mockClient.getPropertyValues.mockRejectedValueOnce(networkError);

        const result = await fetchChannelAttributeValues(serverUrl, channelId);
        expect(result).toEqual({error: networkError});
    });

    it('should report an error and leave existing values untouched when the local write fails', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const existing = {...channelValue, id: 'cv-existing'};
        await operator.handlePropertyValues({values: [existing], prepareRecordsOnly: false});
        await setAccessControlGroupId(serverUrl, CLASSIFICATIONS_GROUP_NAME);

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([channelValue]);
        jest.spyOn(operator, 'batchRecords').mockRejectedValueOnce(new Error('write failed'));

        const result = await fetchChannelAttributeValues(serverUrl, channelId);

        expect(result.error).toBeDefined();

        const values = await getStoredValues(database, channelId);
        expect(values.map((v) => v.id)).toEqual(['cv-existing']);
    });

    it('should isolate values across different targets', async () => {
        const {operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyValues({values: [systemValue], prepareRecordsOnly: false});

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([channelValue]);
        await operator.handlePropertyFields({fields: [channelField], prepareRecordsOnly: false});

        await fetchChannelAttributeValues(serverUrl, channelId);

        expect(await getStoredValues(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID)).toHaveLength(1);
        expect(await getStoredValues(database, channelId)).toHaveLength(1);
    });

    it('should force a field refresh when the value references an unknown option', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [channelField], prepareRecordsOnly: false});

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([{...channelValue, value: 'opt-unknown'}]);
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await fetchChannelAttributeValues(serverUrl, channelId);

        expect(mockClient.getPropertyFields).toHaveBeenCalled();

        // Cache key is fieldId:optionId so the guard is scoped to the field, preventing
        // an option with the same short id on a different field from hitting the guard.
        expect(EphemeralStore.getClassificationFieldSyncAttempted(serverUrl, 'channel-field-id:opt-unknown')).toBe(true);
    });

    it('should look the option up on the channel field rather than the system field', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const channelOnly = {...channelField, attrs: {options: [{id: 'opt-channel-only', name: 'CHANNEL ONLY', color: '#00FF00'}]}};
        await operator.handlePropertyFields({fields: [systemField, channelOnly], prepareRecordsOnly: false});

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([{...channelValue, value: 'opt-channel-only'}]);

        await fetchChannelAttributeValues(serverUrl, channelId);

        expect(mockClient.getPropertyFields).not.toHaveBeenCalled();
    });

    it('should not force a field refresh when the value option is already known', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [channelField], prepareRecordsOnly: false});

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([channelValue]); // value opt-secret is a known option

        await fetchChannelAttributeValues(serverUrl, channelId);

        expect(mockClient.getPropertyFields).not.toHaveBeenCalled();
        expect(EphemeralStore.getClassificationFieldSyncAttempted(serverUrl, 'channel-field-id:opt-secret')).toBe(false);
    });

    it('should not force a field refresh again for an option already attempted this session', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [channelField], prepareRecordsOnly: false});
        EphemeralStore.setClassificationFieldSyncAttempted(serverUrl, 'channel-field-id:opt-unknown');

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([{...channelValue, value: 'opt-unknown'}]);

        await fetchChannelAttributeValues(serverUrl, channelId);

        expect(mockClient.getPropertyFields).not.toHaveBeenCalled();
    });

    it('should not mark the option attempted when the forced refresh fails', async () => {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handlePropertyFields({fields: [channelField], prepareRecordsOnly: false});

        setConfig({FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyValues.mockResolvedValueOnce([{...channelValue, value: 'opt-unknown'}]);
        mockClient.getPropertyFields.mockRejectedValueOnce(new Error('network failure'));

        await fetchChannelAttributeValues(serverUrl, channelId);

        // A transient refresh failure must leave the guard unset so a later update retries.
        expect(EphemeralStore.getClassificationFieldSyncAttempted(serverUrl, 'channel-field-id:opt-unknown')).toBe(false);
    });
});

describe('refreshChannelAttributeData', () => {
    const channelId = 'channel-123';

    it('should force both the field and the channel value fetches', async () => {
        EphemeralStore.setClassificationBannerFetched(serverUrl);
        EphemeralStore.setChannelAttributeValuesSynced(serverUrl, channelId);
        setConfig({FeatureFlagClassificationMarkings: 'true', FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);
        mockClient.getPropertyValues.mockResolvedValueOnce([]);

        const result = await refreshChannelAttributeData(serverUrl, channelId);

        expect(result).toEqual({});
        expect(mockClient.getPropertyFields).toHaveBeenCalled();
        expect(mockClient.getPropertyValues).toHaveBeenCalledTimes(1);
        expect(mockClient.getPropertyValues).toHaveBeenCalledWith(expect.any(String), 'channel', channelId);
    });

    it('should skip the channel values without a channel id', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true', FeatureFlagChannelAttributes: 'true'});
        mockClient.getPropertyFields.mockResolvedValueOnce([systemField]);
        mockClient.getPropertyFields.mockResolvedValueOnce([channelField]);
        mockClient.getSystemPropertyValues.mockResolvedValueOnce([systemValue]);

        await refreshChannelAttributeData(serverUrl);

        expect(mockClient.getPropertyFields).toHaveBeenCalled();
        expect(mockClient.getPropertyValues).not.toHaveBeenCalled();
    });

    it('should return the error of a failed fetch', async () => {
        setConfig({FeatureFlagClassificationMarkings: 'true', FeatureFlagChannelAttributes: 'true'});
        const networkError = new Error('network failure');
        mockClient.getPropertyFields.mockRejectedValueOnce(networkError);
        mockClient.getPropertyValues.mockResolvedValueOnce([]);

        const result = await refreshChannelAttributeData(serverUrl, channelId);

        expect(result).toEqual({error: networkError});
    });
});
