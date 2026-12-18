// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {StyleSheet} from 'react-native';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {resyncPostAttributeOptions} from '@actions/remote/post_attributes';
import {fetchMissingProfilesByIds} from '@actions/remote/user';
import {ActionType, License, Screens} from '@constants';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import {getPostById} from '@queries/servers/post';
import {navigateToScreen} from '@screens/navigation';
import {showPostAttributesSheet} from '@screens/post_attributes/show';
import {fireEvent, renderWithEverything, waitFor} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import PostAttributes from './index';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';

jest.mock('@actions/remote/user', () => ({
    fetchMissingProfilesByIds: jest.fn(),
}));
jest.mock('@actions/remote/post_attributes', () => ({
    resyncPostAttributeOptions: jest.fn(),
}));
jest.mock('@screens/post_attributes/show', () => ({
    showPostAttributesSheet: jest.fn(),
}));
jest.mock('@screens/navigation', () => ({
    navigateToScreen: jest.fn(),
}));

const serverUrl = 'post-attributes-component.test.com';
const groupId = 'access_control_group';
const postId = 'post1';

const options = [
    {id: 'red', name: 'Red', color: '#C8102E'},
    {id: 'a', name: 'A'},
    {id: 'b', name: 'B'},
    {id: 'c', name: 'C'},
    {id: 'd', name: 'D'},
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

const makeValue = (fieldId: string, value: unknown): PropertyValue<unknown> => ({
    id: `val-${fieldId}`,
    field_id: fieldId,
    target_id: postId,
    target_type: 'post',
    group_id: groupId,
    value,
    create_at: 1,
    update_at: 1,
    delete_at: 0,
});

describe('PostAttributes', () => {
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

    const renderFor = async (location: string = Screens.CHANNEL, showAddReaction?: boolean) => {
        const post = (await getPostById(database, postId))!;
        return renderWithEverything(
            <PostAttributes
                post={post}
                location={location}
                showAddReaction={showAddReaction}
            />,
            {database, serverUrl},
        );
    };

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

    it('should show a chip per attribute with a value, in the channel', async () => {
        await seed(
            [makeField('status', 'select', {options}), makeField('note', 'text'), makeField('empty', 'text')],
            [makeValue('status', 'red'), makeValue('note', 'hello')],
        );

        const {findByText, queryByTestId, getByTestId} = await renderFor(Screens.CHANNEL);

        expect(await findByText('Red')).toBeTruthy();
        expect(await findByText('hello')).toBeTruthy();
        expect(getByTestId(`post_attributes.${postId}.chip.status.value`).props.accessibilityLabel).toBe('status: Red');
        expect(queryByTestId(`post_attributes.${postId}.chip.empty`)).toBeNull();
        expect(queryByTestId(`post_attributes.${postId}.more`)).toBeNull();
    });

    it.each([Screens.THREAD, Screens.PERMALINK])('should show the chips in %s', async (location) => {
        await seed([makeField('note', 'text')], [makeValue('note', 'hello')]);

        const {findByText} = await renderFor(location);

        expect(await findByText('hello')).toBeTruthy();
    });

    it('should show nothing in search results', async () => {
        await seed([makeField('note', 'text')], [makeValue('note', 'hello')]);

        const {queryByText, queryByTestId} = await renderFor(Screens.SEARCH);

        expect(queryByText('hello')).toBeNull();
        expect(queryByTestId(`post_attributes.${postId}`)).toBeNull();
    });

    it('should show nothing when post attributes are off', async () => {
        await seed([makeField('note', 'text')], [makeValue('note', 'hello')]);
        await operator.handleConfigs({configs: [{id: 'FeatureFlagPostAttributes', value: 'false'}], configsToDelete: [], prepareRecordsOnly: false});

        const {queryByText} = await renderFor(Screens.CHANNEL);

        expect(queryByText('hello')).toBeNull();
    });

    it('should show nothing for a post with no values', async () => {
        await seed([makeField('note', 'text')], []);

        const {queryByTestId} = await renderFor(Screens.CHANNEL);

        expect(queryByTestId(`post_attributes.${postId}`)).toBeNull();
    });

    it('should draw no chip for a hidden field, and nothing when every value is on a hidden field', async () => {
        await seed(
            [makeField('note', 'text', {sort_order: 1, visibility: 'hidden'}), makeField('status', 'text', {sort_order: 2})],
            [makeValue('note', 'hidden value'), makeValue('status', 'shown value')],
        );

        const {findByText, queryByText} = await renderFor(Screens.CHANNEL);

        expect(await findByText('shown value')).toBeTruthy();
        expect(queryByText('hidden value')).toBeNull();
    });

    it('should show nothing for a post whose only values are on hidden fields', async () => {
        await seed([makeField('note', 'text', {visibility: 'hidden'})], [makeValue('note', 'hidden value')]);

        const {queryByTestId} = await renderFor(Screens.CHANNEL);

        expect(queryByTestId(`post_attributes.${postId}`)).toBeNull();
    });

    it('should count only the chips that are drawn behind "+N", and say only those in the accessibility label', async () => {
        const ids = ['a1', 'a2', 'a3', 'a4', 'a5'];
        await seed(
            ids.map((id) => makeField(id, 'text', {sort_order: ids.indexOf(id), visibility: id === 'a2' ? 'hidden' : 'when_set'})),
            ids.map((id) => makeValue(id, `value ${id}`)),
        );

        const {findByText, queryByText, findByTestId} = await renderFor(Screens.CHANNEL);

        expect(await findByText('value a4')).toBeTruthy();
        expect(queryByText('value a2')).toBeNull();
        expect(queryByText('value a5')).toBeNull();
        expect(await findByText('+1')).toBeTruthy();
        expect((await findByTestId(`post_attributes.${postId}`)).props.accessibilityLabel).toBe('a1: value a1, a3: value a3, a4: value a4, a5: value a5');
    });

    it('should show "Attributes unavailable", and not the stored values, when the server could not load them', async () => {
        await seed([makeField('note', 'text')], [makeValue('note', 'stale')], {property_values_unavailable: true});

        const {findByText, queryByText} = await renderFor(Screens.CHANNEL);

        expect(await findByText('Attributes unavailable')).toBeTruthy();
        expect(queryByText('stale')).toBeNull();
    });

    it('should show "Attributes unavailable" only where the chips show', async () => {
        await seed([makeField('note', 'text')], [], {property_values_unavailable: true});

        const {queryByText} = await renderFor(Screens.SEARCH);

        expect(queryByText('Attributes unavailable')).toBeNull();
    });

    it('should show three chips and "+2" for five attributes', async () => {
        const ids = ['a1', 'a2', 'a3', 'a4', 'a5'];
        await seed(ids.map((id) => makeField(id, 'text')), ids.map((id) => makeValue(id, `value ${id}`)));

        const {findByText, queryByText, getByTestId} = await renderFor(Screens.CHANNEL);

        expect(await findByText('value a1')).toBeTruthy();
        expect(await findByText('value a3')).toBeTruthy();
        expect(queryByText('value a4')).toBeNull();
        expect(queryByText('value a5')).toBeNull();
        expect(await findByText('+2')).toBeTruthy();
        expect(getByTestId(`post_attributes.${postId}.more`)).toBeTruthy();
    });

    it('should lay the chips out on one line, 4 apart, 2 under the body\'s own top padding', async () => {
        await seed([makeField('a1', 'text'), makeField('a2', 'text')], [makeValue('a1', 'x'), makeValue('a2', 'y')]);

        const {findByTestId} = await renderFor(Screens.CHANNEL);

        const row = StyleSheet.flatten((await findByTestId(`post_attributes.${postId}`)).props.style);
        expect(row.flexDirection).toBe('row');
        expect(row.flexWrap).toBeUndefined();
        expect(row.gap).toBe(4);
        expect(row.marginTop).toBe(2);
        expect(row.marginBottom).toBeUndefined();
    });

    it('should uppercase a chip that has its option\'s colour, and keep a neutral one as stored', async () => {
        await seed(
            [makeField('status', 'select', {options, sort_order: 1}), makeField('note', 'text', {sort_order: 2})],
            [makeValue('status', 'red'), makeValue('note', 'Needs review')],
        );

        const {findByTestId} = await renderFor(Screens.CHANNEL);

        const coloured = StyleSheet.flatten((await findByTestId(`post_attributes.${postId}.chip.status.value`)).props.style);
        const neutral = StyleSheet.flatten((await findByTestId(`post_attributes.${postId}.chip.note.value`)).props.style);
        expect(coloured.textTransform).toBe('uppercase');
        expect(neutral.textTransform).toBeUndefined();
    });

    it('should join the options of a multiselect in one chip', async () => {
        await seed(
            [makeField('two', 'multiselect', {options, sort_order: 1}), makeField('four', 'multiselect', {options, sort_order: 2})],
            [makeValue('two', ['a', 'b']), makeValue('four', ['a', 'b', 'c', 'd'])],
        );

        const {findByText} = await renderFor(Screens.CHANNEL);

        expect(await findByText('A, B')).toBeTruthy();
        expect(await findByText('A + 3 more')).toBeTruthy();
    });

    it('should show the name of the user of a user attribute, and fetch a profile that is not stored', async () => {
        const user = TestHelper.fakeUser({id: 'user1', username: 'maria', first_name: '', last_name: '', nickname: ''});
        await operator.handleUsers({users: [user], prepareRecordsOnly: false});
        await seed([makeField('owner', 'user'), makeField('reviewer', 'user')], [makeValue('owner', 'user1'), makeValue('reviewer', 'user2')]);

        const {findByText} = await renderFor(Screens.CHANNEL);

        expect(await findByText('maria')).toBeTruthy();
        expect(await findByText('Someone')).toBeTruthy();
        await waitFor(() => expect(fetchMissingProfilesByIds).toHaveBeenCalledWith(serverUrl, ['user2']));
        expect(fetchMissingProfilesByIds).toHaveBeenCalledTimes(1);
    });

    it('should ask for a field refetch when a value names an option the field does not have', async () => {
        await seed([makeField('status', 'select', {options})], [makeValue('status', 'unknown-option')]);

        await renderFor(Screens.CHANNEL);

        await waitFor(() => expect(resyncPostAttributeOptions).toHaveBeenCalledWith(serverUrl, [{fieldId: 'status', optionIds: ['unknown-option']}]));
    });

    it('should not look up the users or options of a hidden field', async () => {
        await seed(
            [makeField('note', 'text'), makeField('owner', 'user', {visibility: 'hidden'}), makeField('status', 'select', {options, visibility: 'hidden'})],
            [makeValue('note', 'shown'), makeValue('owner', 'user2'), makeValue('status', 'unknown-option')],
        );

        const {findByText} = await renderFor(Screens.CHANNEL);
        await findByText('shown');

        expect(fetchMissingProfilesByIds).not.toHaveBeenCalled();
        expect(resyncPostAttributeOptions).not.toHaveBeenCalled();
    });

    it('should not ask for a field refetch when every option resolves', async () => {
        await seed([makeField('status', 'select', {options})], [makeValue('status', 'red')]);

        const {findByText} = await renderFor(Screens.CHANNEL);
        await findByText('Red');

        expect(resyncPostAttributeOptions).not.toHaveBeenCalled();
    });

    describe('opening the attributes', () => {
        const seedFive = async () => {
            const ids = ['a1', 'a2', 'a3', 'a4', 'a5'];
            await seed(ids.map((id) => makeField(id, 'text')), ids.map((id) => makeValue(id, `value ${id}`)));
        };

        it('should open the attributes of the post when the row is pressed', async () => {
            await seedFive();
            const {findByTestId} = await renderFor(Screens.CHANNEL);

            fireEvent.press(await findByTestId(`post_attributes.${postId}`));

            expect(showPostAttributesSheet).toHaveBeenCalledTimes(1);
            expect(showPostAttributesSheet).toHaveBeenCalledWith(postId);
        });

        it('should open the attributes of the post when the "+N" chip is pressed', async () => {
            await seedFive();
            const {findByText} = await renderFor(Screens.CHANNEL);

            fireEvent.press(await findByText('+2'));

            expect(showPostAttributesSheet).toHaveBeenCalledWith(postId);
        });

        it('should not open the attributes when the row says the attributes are unavailable', async () => {
            await seed([makeField('note', 'text')], [], {property_values_unavailable: true});
            const {findByText} = await renderFor(Screens.CHANNEL);

            fireEvent.press(await findByText('Attributes unavailable'));

            expect(showPostAttributesSheet).not.toHaveBeenCalled();
        });

        it('should open the post options, with the screen, when the row is long pressed', async () => {
            await seedFive();
            const {findByTestId} = await renderFor(Screens.THREAD);

            fireEvent(await findByTestId(`post_attributes.${postId}`), 'longPress');

            await waitFor(() => expect(navigateToScreen).toHaveBeenCalledWith(Screens.POST_OPTIONS, {sourceScreen: Screens.THREAD, postId, showAddReaction: true}));
            expect(showPostAttributesSheet).not.toHaveBeenCalled();
        });

        it('should open the post options without the reactions when the post hides them', async () => {
            await seedFive();
            const {findByTestId} = await renderFor(Screens.CHANNEL, false);

            fireEvent(await findByTestId(`post_attributes.${postId}`), 'longPress');

            await waitFor(() => expect(navigateToScreen).toHaveBeenCalledWith(Screens.POST_OPTIONS, {sourceScreen: Screens.CHANNEL, postId, showAddReaction: false}));
        });

        it('should list every chip in the accessibility label, the ones behind "+N" too', async () => {
            await seedFive();
            const {findByTestId} = await renderFor(Screens.CHANNEL);

            const row = await findByTestId(`post_attributes.${postId}`);

            expect(row.props.accessibilityRole).toBe('button');
            expect(row.props.accessibilityLabel).toBe('a1: value a1, a2: value a2, a3: value a3, a4: value a4, a5: value a5');
            expect(row.props.accessibilityHint).toBe('Opens the attributes of this post');
        });

        it('should show the unavailable text as plain text, with no button role, hint or long press', async () => {
            await seed([makeField('note', 'text')], [], {property_values_unavailable: true});
            const {findByTestId, findByText} = await renderFor(Screens.CHANNEL);

            const row = await findByTestId(`post_attributes.${postId}`);

            expect(await findByText('Attributes unavailable')).toBeTruthy();
            expect(row.props.accessibilityRole).toBeUndefined();
            expect(row.props.accessibilityHint).toBeUndefined();
            expect(row.props.onLongPress).toBeUndefined();
        });
    });
});
