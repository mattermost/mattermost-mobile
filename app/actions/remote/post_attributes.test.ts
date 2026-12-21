// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q, type Database} from '@nozbe/watermelondb';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {resyncStaleOptions} from '@actions/remote/classification';
import {License} from '@constants';
import {MM_TABLES, SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import EphemeralStore from '@store/ephemeral_store';
import TestHelper from '@test/test_helper';

import {fetchPostAttributeValues, postAttributeWriteLockKey, resyncPostAttributeOptions} from './post_attributes';

import type {PostModel, PropertyValueModel} from '@database/models/server';
import type ServerDataOperator from '@database/operator/server_data_operator';

jest.mock('@actions/remote/classification', () => ({
    resyncStaleOptions: jest.fn(),
}));

const serverUrl = 'post-attributes.test.com';
const groupId = 'access_control_group';
const postId = 'post1';

const mockClient = {
    getPropertyValues: jest.fn(),
};

const makeValue = (fieldId: string, value: unknown, overrides?: Partial<PropertyValue<unknown>>): PropertyValue<unknown> => ({
    id: `val-${fieldId}`,
    field_id: fieldId,
    target_id: postId,
    target_type: 'post',
    group_id: groupId,
    value,
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    ...overrides,
});

let database: Database;
let operator: ServerDataOperator;

const storedValues = async (targetId = postId) => {
    const records = await database.get<PropertyValueModel>(MM_TABLES.SERVER.PROPERTY_VALUE).query(Q.where('target_id', targetId)).fetch();
    return records.map((r) => [r.id, r.value]).sort();
};

const enablePostAttributes = async (enabled = true) => {
    await operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: License.SKU_SHORT_NAME.EnterpriseAdvanced}}],
        prepareRecordsOnly: false,
    });
    await operator.handleConfigs({
        configs: [{id: 'BuildEnterpriseReady', value: 'true'}, {id: 'FeatureFlagPostAttributes', value: enabled ? 'true' : 'false'}],
        configsToDelete: [],
        prepareRecordsOnly: false,
    });
};

beforeAll(() => {
    // @ts-expect-error mock client
    NetworkManager.getClient = () => mockClient;
});

beforeEach(async () => {
    await DatabaseManager.init([serverUrl]);
    ({database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl));
    jest.clearAllMocks();
    mockClient.getPropertyValues.mockResolvedValue([]);
    await setAccessControlGroupId(serverUrl, groupId);
    await operator.handlePosts({
        actionType: 'POSTS_RECEIVED_NEW',
        order: [postId],
        posts: [TestHelper.fakePost({id: postId, channel_id: 'channel1'})],
        prepareRecordsOnly: false,
    });
});

afterEach(async () => {
    await DatabaseManager.destroyServerDatabase(serverUrl);
});

describe('fetchPostAttributeValues', () => {
    it('should store the values the server returns and prune the ones it does not, in our group only', async () => {
        await enablePostAttributes();
        await operator.handlePropertyValues({
            values: [makeValue('stale', 'x'), makeValue('other', 'boards', {id: 'val-boards', group_id: 'boards_group'})],
            prepareRecordsOnly: false,
        });
        mockClient.getPropertyValues.mockResolvedValueOnce([makeValue('fresh', 'y')]);

        const result = await fetchPostAttributeValues(serverUrl, postId);

        expect(result).toEqual({});
        expect(mockClient.getPropertyValues).toHaveBeenCalledWith('access_control', 'post', postId);
        expect(await storedValues()).toEqual([['val-boards', 'boards'], ['val-fresh', 'y']]);
    });

    it('should drop the values of a field cleared while the request was in flight, and keep the others', async () => {
        await enablePostAttributes();
        await operator.handlePropertyValues({values: [makeValue('cleared-in-flight', 'stored')], prepareRecordsOnly: false});
        mockClient.getPropertyValues.mockImplementationOnce(async () => {
            EphemeralStore.markPropertyFieldValuesCleared(serverUrl, 'cleared-in-flight');
            return [makeValue('cleared-in-flight', 'old'), makeValue('kept', 'y')];
        });

        const result = await fetchPostAttributeValues(serverUrl, postId);

        expect(result).toEqual({});
        expect(await storedValues()).toEqual([['val-kept', 'y']]);
    });

    it('should drop a field cleared after the response arrived and before its values were written', async () => {
        await enablePostAttributes();
        mockClient.getPropertyValues.mockResolvedValueOnce([makeValue('cleared-before-write', 'old'), makeValue('kept', 'y')]);
        const write = database.write.bind(database);
        jest.spyOn(database, 'write').mockImplementationOnce((work, description) => {
            EphemeralStore.markPropertyFieldValuesCleared(serverUrl, 'cleared-before-write');
            return write(work, description);
        });

        const result = await fetchPostAttributeValues(serverUrl, postId);

        expect(result).toEqual({});
        expect(await storedValues()).toEqual([['val-kept', 'y']]);
    });

    it('should make no request for a post that is not stored', async () => {
        await enablePostAttributes();

        await fetchPostAttributeValues(serverUrl, 'unknown-post');

        expect(mockClient.getPropertyValues).not.toHaveBeenCalled();
    });

    it('should make no request when post attributes are off', async () => {
        await enablePostAttributes(false);

        await fetchPostAttributeValues(serverUrl, postId);

        expect(mockClient.getPropertyValues).not.toHaveBeenCalled();
    });

    it('should read again for a refetch asked for while another is in flight, and keep the later answer', async () => {
        await enablePostAttributes();

        // The first request was answered before the change that the second event announces.
        let answerFirst: (values: Array<PropertyValue<unknown>>) => void = () => undefined;
        mockClient.getPropertyValues.
            mockImplementationOnce(() => new Promise((resolve) => {
                answerFirst = resolve;
            })).
            mockResolvedValueOnce([makeValue('f1', 'new', {update_at: 2})]);

        const first = fetchPostAttributeValues(serverUrl, postId);
        const second = fetchPostAttributeValues(serverUrl, postId);
        await TestHelper.wait(0);
        answerFirst([makeValue('f1', 'old')]);
        await Promise.all([first, second]);

        expect(mockClient.getPropertyValues).toHaveBeenCalledTimes(2);
        expect(await storedValues()).toEqual([['val-f1', 'new']]);
    });

    it('should hold the post\'s lock around the request', async () => {
        await enablePostAttributes();
        const events: string[] = [];
        let queued: Promise<void> = Promise.resolve();
        mockClient.getPropertyValues.mockImplementationOnce(async () => {
            // Anything that takes the lock queues behind the fetch, which is still holding it here.
            queued = EphemeralStore.runExclusive(postAttributeWriteLockKey(serverUrl, postId), async () => {
                events.push('lock taken by someone else');
            });
            await new Promise((resolve) => setTimeout(resolve, 20));
            events.push('request done');
            return [];
        });

        await fetchPostAttributeValues(serverUrl, postId);
        await queued;

        expect(events).toEqual(['request done', 'lock taken by someone else']);
    });

    it('should wait for the lock of the post before it makes the request', async () => {
        await enablePostAttributes();
        let release: () => void = () => undefined;
        const held = EphemeralStore.runExclusive(postAttributeWriteLockKey(serverUrl, postId), () => new Promise<void>((resolve) => {
            release = resolve;
        }));

        const fetched = fetchPostAttributeValues(serverUrl, postId);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(mockClient.getPropertyValues).not.toHaveBeenCalled();

        release();
        await Promise.all([held, fetched]);
        expect(mockClient.getPropertyValues).toHaveBeenCalledTimes(1);
    });

    describe('a post marked as having its values unavailable', () => {
        const markUnavailable = async () => {
            const post = await database.get<PostModel>(MM_TABLES.SERVER.POST).find(postId);
            await database.write(() => post.update((p) => {
                p.metadata = {...p.metadata, property_values_unavailable: true};
            }));
        };
        const isUnavailable = async () => {
            const post = await database.get<PostModel>(MM_TABLES.SERVER.POST).find(postId);
            return post.metadata?.property_values_unavailable;
        };

        it('should clear the flag when the refetch succeeds', async () => {
            await enablePostAttributes();
            await markUnavailable();
            expect(await isUnavailable()).toBe(true);
            mockClient.getPropertyValues.mockResolvedValueOnce([makeValue('f1', 'y')]);

            await fetchPostAttributeValues(serverUrl, postId);

            expect(await isUnavailable()).toBe(false);
            expect(await storedValues()).toEqual([['val-f1', 'y']]);
        });

        it('should keep the flag when the refetch fails', async () => {
            await enablePostAttributes();
            await markUnavailable();
            mockClient.getPropertyValues.mockRejectedValueOnce(new Error('boom'));

            await fetchPostAttributeValues(serverUrl, postId);

            expect(await isUnavailable()).toBe(true);
        });
    });

    it('should return the error, and store nothing, when the request fails', async () => {
        await enablePostAttributes();
        mockClient.getPropertyValues.mockRejectedValueOnce(new Error('boom'));

        const result = await fetchPostAttributeValues(serverUrl, postId);

        expect(result.error).toBeDefined();
        expect(await storedValues()).toEqual([]);
    });

    it('should store nothing for a post deleted while the request was in flight', async () => {
        await enablePostAttributes();
        mockClient.getPropertyValues.mockImplementationOnce(async () => {
            const post = await database.get(MM_TABLES.SERVER.POST).find(postId);
            await database.write(() => post.destroyPermanently());
            return [makeValue('f1', 'late')];
        });

        const result = await fetchPostAttributeValues(serverUrl, postId);

        expect(result).toEqual({});
        expect(await storedValues()).toEqual([]);
    });

    it('should only merge the values while the group id is unknown', async () => {
        await enablePostAttributes();
        await setAccessControlGroupId(serverUrl, '');
        await operator.handlePropertyValues({values: [makeValue('kept', 'x')], prepareRecordsOnly: false});
        mockClient.getPropertyValues.mockResolvedValueOnce([makeValue('fresh', 'y')]);

        await fetchPostAttributeValues(serverUrl, postId);

        expect(await storedValues()).toEqual([['val-fresh', 'y'], ['val-kept', 'x']]);
    });
});

describe('resyncPostAttributeOptions', () => {
    const mockedResync = jest.mocked(resyncStaleOptions);

    it('should ask for a field refetch with the unresolved option ids of each field', async () => {
        await resyncPostAttributeOptions(serverUrl, [{fieldId: 'f1', optionIds: ['o1', 'o2']}]);

        expect(mockedResync).toHaveBeenCalledTimes(1);
        expect(mockedResync).toHaveBeenCalledWith(serverUrl, database, [{field_id: 'f1', value: ['o1', 'o2']}]);
    });

    it('should not ask again for an option whose refetch is in flight', async () => {
        let finish: () => void = () => undefined;
        mockedResync.mockImplementationOnce(() => new Promise<void>((resolve) => {
            finish = resolve;
        }));

        const first = resyncPostAttributeOptions(serverUrl, [{fieldId: 'f1', optionIds: ['o1']}]);
        await resyncPostAttributeOptions(serverUrl, [{fieldId: 'f1', optionIds: ['o1']}]);
        expect(mockedResync).toHaveBeenCalledTimes(1);

        await resyncPostAttributeOptions(serverUrl, [{fieldId: 'f1', optionIds: ['o1', 'o2']}]);
        expect(mockedResync).toHaveBeenLastCalledWith(serverUrl, database, [{field_id: 'f1', value: ['o2']}]);

        finish();
        await first;
    });
});
