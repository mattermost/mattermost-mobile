// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q, type Database} from '@nozbe/watermelondb';

import {ActionType} from '@constants';
import {MM_TABLES, SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';

import type {PropertyValueModel} from '@database/models/server';
import type ServerDataOperator from '@database/operator/server_data_operator';
import type PostModel from '@typings/database/models/servers/post';

const {POST, PROPERTY_VALUE} = MM_TABLES.SERVER;

const serverUrl = 'post-property-values.test.com';
const groupId = 'access_control_group';
const otherGroupId = 'boards_group';
const channelId = 'channel1';

const makePost = (id: string, overrides?: Partial<Post>): Post => ({
    id,
    create_at: 1000,
    update_at: 1000,
    edit_at: 0,
    delete_at: 0,
    is_pinned: false,
    user_id: 'user1',
    channel_id: channelId,
    root_id: '',
    original_id: '',
    message: `message of ${id}`,
    type: '',
    props: {},
    hashtags: '',
    pending_post_id: '',
    reply_count: 0,
    metadata: {},
    ...overrides,
} as Post);

const makeValue = (postId: string, fieldId: string, value: unknown, overrides?: Partial<PropertyValue<unknown>>): PropertyValue<unknown> => ({
    id: `val-${postId}-${fieldId}`,
    field_id: fieldId,
    target_id: postId,
    target_type: 'post',
    group_id: groupId,
    value,
    create_at: 1000,
    update_at: 1000,
    delete_at: 0,
    ...overrides,
});

describe('handlePosts: post attribute values', () => {
    let operator: ServerDataOperator;
    let database: Database;

    const handle = (posts: Post[], extra?: Partial<Parameters<ServerDataOperator['handlePosts']>[0]>) => operator.handlePosts({
        actionType: ActionType.POSTS.RECEIVED_IN_CHANNEL,
        order: posts.map((p) => p.id),
        posts,
        prepareRecordsOnly: false,
        ...extra,
    });

    const storedValues = async (targetId?: string) => {
        const clauses = targetId ? [Q.where('target_id', targetId)] : [];
        const records = await database.get<PropertyValueModel>(PROPERTY_VALUE).query(...clauses).fetch();
        return records.map((r) => r.id).sort();
    };

    const seed = (values: Array<PropertyValue<unknown>>) => operator.handlePropertyValues({values, prepareRecordsOnly: false});

    const setGroupId = (value: string) => operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.ACCESS_CONTROL_GROUP_ID, value}],
        prepareRecordsOnly: false,
    });

    const storedPost = (id: string) => database.get<PostModel>(POST).find(id);

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        ({operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl));
        await setGroupId(groupId);
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should store the values of metadata.property_values and remove them from the stored metadata', async () => {
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'a'), makeValue('p1', 'f2', 'b')], property_values_unavailable: false}});

        await handle([post]);

        expect(await storedValues('p1')).toEqual(['val-p1-f1', 'val-p1-f2']);
        const metadata = (await storedPost('p1')).metadata;
        expect(metadata?.property_values).toBeUndefined();
        expect(metadata?.property_values_unavailable).toBe(false);
    });

    it('should prune a stale value of our group, and keep another group\'s value, when the server reports the post as hydrated', async () => {
        await seed([
            makeValue('p1', 'f1', 'old'),
            makeValue('p1', 'f2', 'stale'),
            makeValue('p1', 'f3', 'boards', {id: 'val-p1-boards', group_id: otherGroupId}),
            makeValue('p2', 'f1', 'untouched'),
        ]);
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'new', {update_at: 2000})], property_values_unavailable: false}});

        await handle([post]);

        expect(await storedValues('p1')).toEqual(['val-p1-boards', 'val-p1-f1']);
        expect(await storedValues('p2')).toEqual(['val-p2-f1']);
        const rows = await database.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('id', 'val-p1-f1')).fetch();
        expect(rows[0].value).toBe('new');
    });

    it('should prune nothing when the response does not say the post was hydrated', async () => {
        await seed([makeValue('p1', 'f1', 'a'), makeValue('p1', 'f2', 'b')]);
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'a2', {update_at: 2000})]}});

        await handle([post]);

        expect(await storedValues('p1')).toEqual(['val-p1-f1', 'val-p1-f2']);
    });

    it('should prune every value of our group on a post hydrated with no values', async () => {
        await seed([
            makeValue('p1', 'f1', 'a'),
            makeValue('p1', 'f2', 'b'),
            makeValue('p1', 'f3', 'boards', {id: 'val-p1-boards', group_id: otherGroupId}),
        ]);
        const post = makePost('p1', {metadata: {property_values_unavailable: false}});

        await handle([post]);

        expect(await storedValues('p1')).toEqual(['val-p1-boards']);
    });

    it('should keep the stored values, and keep the flag, when the server could not load the values', async () => {
        await seed([makeValue('p1', 'f1', 'a')]);
        const post = makePost('p1', {metadata: {property_values_unavailable: true}});

        await handle([post]);

        expect(await storedValues('p1')).toEqual(['val-p1-f1']);
        expect((await storedPost('p1')).metadata?.property_values_unavailable).toBe(true);
    });

    it('should merge the values and prune nothing while the group id is unknown', async () => {
        await setGroupId('');
        await seed([makeValue('p1', 'f2', 'stale')]);
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'a')], property_values_unavailable: false}});

        await handle([post]);

        expect(await storedValues('p1')).toEqual(['val-p1-f1', 'val-p1-f2']);
    });

    it('should neither store nor prune the values of a post a websocket event wrote to after the request started', async () => {
        await seed([makeValue('touched', 'f1', 'kept'), makeValue('touched', 'f2', 'kept too')]);
        const touched = makePost('touched', {metadata: {property_values: [makeValue('touched', 'f9', 'late')], property_values_unavailable: false}});
        const untouched = makePost('untouched', {metadata: {property_values: [makeValue('untouched', 'f1', 'a')], property_values_unavailable: false}});

        await handle([touched, untouched], {postValuesTouchedSince: (postId) => postId === 'touched'});

        expect(await storedValues('touched')).toEqual(['val-touched-f1', 'val-touched-f2']);
        expect(await storedValues('untouched')).toEqual(['val-untouched-f1']);
    });

    it('should store the post and keep a websocket value created after handlePosts prepared the posts and before the caller commits them', async () => {
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'fetched', {update_at: 2000})], property_values_unavailable: false}});

        const {models} = await handle([post], {prepareRecordsOnly: true, postValuesTouchedSince: () => false});

        // A websocket event creates the same value while the caller is still fetching authors.
        await seed([makeValue('p1', 'f1', 'from websocket', {update_at: 3000})]);
        await operator.batchRecords(models, 'test', true);

        expect((await storedPost('p1')).id).toBe('p1');
        const stored = await database.get<PropertyValueModel>(PROPERTY_VALUE).find('val-p1-f1');
        expect(stored.value).toBe('from websocket');
    });

    it('should drop the values of a field cleared after the request started, and store the post\'s other values', async () => {
        await seed([makeValue('p1', 'f1', 'stored before the clear')]);
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'old'), makeValue('p1', 'f2', 'b')], property_values_unavailable: false}});

        await handle([post], {postValuesTouchedSince: (_postId, fieldId) => fieldId === 'f1'});

        expect(await storedValues('p1')).toEqual(['val-p1-f2']);
    });

    it('should reject, and store none of the posts, when the values write fails', async () => {
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'a')], property_values_unavailable: false}});
        jest.spyOn(operator, 'handlePropertyValues').mockRejectedValueOnce(new Error('write failed'));

        await expect(handle([post])).rejects.toThrow('write failed');

        await expect(storedPost('p1')).rejects.toThrow();
        expect(await storedValues('p1')).toEqual([]);
    });

    it('should not write the values of a post that a websocket event touched while handlePosts ran', async () => {
        await seed([makeValue('p1', 'f1', 'kept')]);
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f2', 'fetched')], property_values_unavailable: false}});

        // Not touched when the post is read, touched by the time its values are written.
        let checks = 0;
        await handle([post], {postValuesTouchedSince: () => ++checks > 1});

        expect(await storedValues('p1')).toEqual(['val-p1-f1']);
    });

    it('should take no values from a superseded post', async () => {
        await handle([makePost('p1')], {redactionVerifiedEpoch: 5});
        const post = makePost('p1', {metadata: {property_values: [makeValue('p1', 'f1', 'a')], property_values_unavailable: false}});

        await handle([post], {redactionVerifiedEpoch: 3});

        expect(await storedValues('p1')).toEqual([]);
    });

    it('should keep the values on the metadata of a pending post, and write none', async () => {
        const pending = makePost('pending1', {
            pending_post_id: 'pending1',
            metadata: {property_values: [makeValue('pending1', 'f1', 'a')]},
        });

        await handle([pending], {actionType: ActionType.POSTS.RECEIVED_NEW});

        expect(await storedValues()).toEqual([]);
        expect((await storedPost('pending1')).metadata?.property_values).toHaveLength(1);
    });

    it('should delete the values of a post received as deleted', async () => {
        await handle([makePost('p1'), makePost('p2')]);
        await seed([makeValue('p1', 'f1', 'a'), makeValue('p2', 'f1', 'b')]);

        await handle([makePost('p1', {delete_at: 2000, update_at: 2000})]);

        expect(await storedValues()).toEqual(['val-p2-f1']);
    });

    it('should store no values from the metadata of a post received as deleted', async () => {
        await handle([makePost('p1')]);
        await seed([makeValue('p1', 'f1', 'a')]);
        const deleted = makePost('p1', {delete_at: 2000, update_at: 2000, metadata: {property_values: [makeValue('p1', 'f2', 'b')], property_values_unavailable: false}});

        await handle([deleted]);

        expect(await storedValues('p1')).toEqual([]);
    });

    it('should delete a value stored for a post after the deletion looked it up', async () => {
        await handle([makePost('p1')]);
        const write = database.write.bind(database);
        jest.spyOn(database, 'write').mockImplementationOnce(async (work, description) => {
            // A value refetch for the post commits just before the deletion's write runs.
            await seed([makeValue('p1', 'f1', 'late')]);
            return write(work, description);
        });

        await handle([makePost('p1', {delete_at: 2000, update_at: 2000})]);

        await expect(storedPost('p1')).rejects.toThrow();
        expect(await storedValues('p1')).toEqual([]);
    });

    it('should not touch a post\'s values when the response says nothing about them', async () => {
        await seed([makeValue('p1', 'f1', 'a')]);

        await handle([makePost('p1', {metadata: {reactions: []}})]);

        expect(await storedValues('p1')).toEqual(['val-p1-f1']);
    });
});

describe('post comparator and transformer: property_values_unavailable', () => {
    let operator: ServerDataOperator;
    let database: Database;

    const handle = (post: Post) => operator.handlePosts({
        actionType: ActionType.POSTS.RECEIVED_IN_CHANNEL,
        order: [post.id],
        posts: [post],
        prepareRecordsOnly: false,
    });

    const unavailableFlag = async (id: string) => (await database.get<PostModel>(POST).find(id)).metadata?.property_values_unavailable;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        ({operator, database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl));
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should save a post whose only change is the flag going from absent to true', async () => {
        await handle(makePost('p1', {metadata: {reactions: []}}));

        await handle(makePost('p1', {metadata: {property_values_unavailable: true}}));

        expect(await unavailableFlag('p1')).toBe(true);
    });

    it('should save a post whose only change is the flag going from true to false', async () => {
        await handle(makePost('p1', {metadata: {property_values_unavailable: true}}));

        await handle(makePost('p1', {metadata: {property_values_unavailable: false}}));

        expect(await unavailableFlag('p1')).toBe(false);
    });

    it('should keep the stored true when a newer payload has metadata without the flag', async () => {
        await handle(makePost('p1', {metadata: {property_values_unavailable: true}}));

        await handle(makePost('p1', {update_at: 2000, edit_at: 2000, message: 'edited', metadata: {reactions: []}}));

        const stored = await database.get<PostModel>(POST).find('p1');
        expect(stored.message).toBe('edited');
        expect(stored.metadata?.property_values_unavailable).toBe(true);
    });

    it('should not save a payload without the flag that has the same update_at', async () => {
        await handle(makePost('p1', {metadata: {property_values_unavailable: true}}));

        await handle(makePost('p1', {message: 'same update_at', metadata: {reactions: []}}));

        const stored = await database.get<PostModel>(POST).find('p1');
        expect(stored.message).toBe('message of p1');
        expect(stored.metadata?.property_values_unavailable).toBe(true);
    });

    it('should keep the stored flag of a post a websocket event touched after the request started', async () => {
        await handle(makePost('p1', {metadata: {property_values_unavailable: true}}));

        await operator.handlePosts({
            actionType: ActionType.POSTS.RECEIVED_IN_CHANNEL,
            order: ['p1'],
            posts: [makePost('p1', {update_at: 2000, edit_at: 2000, message: 'edited', metadata: {property_values_unavailable: false}})],
            prepareRecordsOnly: false,
            postValuesTouchedSince: () => true,
        });

        const stored = await database.get<PostModel>(POST).find('p1');
        expect(stored.message).toBe('edited');
        expect(stored.metadata?.property_values_unavailable).toBe(true);
    });

    it('should not save a flag change that comes with an older update_at', async () => {
        await handle(makePost('p1', {update_at: 2000, metadata: {property_values_unavailable: true}}));

        await handle(makePost('p1', {update_at: 1000, metadata: {property_values_unavailable: false}}));

        expect(await unavailableFlag('p1')).toBe(true);
    });
});
