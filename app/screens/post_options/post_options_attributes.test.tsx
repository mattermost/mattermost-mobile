// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, screen, waitFor} from '@testing-library/react-native';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {ActionType, License, Screens} from '@constants';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import {dismissBottomSheet} from '@screens/navigation';
import {showPostAttributesSheet} from '@screens/post_attributes/show';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import PostOptions from './index';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';
import type {AvailableScreens} from '@typings/screens/navigation';

const serverUrl = 'post-options-attributes.test.com';
const groupId = 'access_control_group';

jest.mock('react-native-reanimated', () => {
    const Reanimated = require('react-native-reanimated/mock');
    return {
        ...Reanimated,
        useReducedMotion: jest.fn(() => 'never'),
    };
});

jest.mock('@gorhom/bottom-sheet', () => {
    const {ScrollView} = require('react-native');
    return {
        BottomSheetScrollView: ScrollView,
        useBottomSheetInternal: jest.fn().mockReturnValue({
            animatedIndex: {value: 1},
            animatedPosition: {value: 0},
            shouldHandleKeyboardEvents: {value: false},
        }),
    };
});

jest.mock('@screens/bottom_sheet', () => {
    const MockReact = require('react');
    const {View} = require('react-native');
    return ({renderContent, children, testID}: {renderContent?: () => React.ReactNode; children?: React.ReactNode; testID?: string}) =>
        MockReact.createElement(View, {testID: testID || 'bottom-sheet'}, renderContent ? renderContent() : children);
});

jest.mock('@screens/navigation', () => ({
    ...jest.requireActual('@screens/navigation'),
    dismissBottomSheet: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@screens/post_attributes/show', () => ({
    showPostAttributesSheet: jest.fn(),
}));

describe('PostOptions Attributes entry', () => {
    let database: Database;
    let operator: ServerDataOperator;
    let channelId: string;
    let userId: string;

    const field: PropertyField = {
        id: 'note-field',
        group_id: groupId,
        name: 'note',
        type: 'text',
        object_type: 'post',
        target_type: 'system',
        target_id: '',
        create_at: 1,
        update_at: 1,
        delete_at: 0,
        attrs: {},
    };

    const hideField = () => operator.handlePropertyFields({fields: [{...field, update_at: 2, attrs: {visibility: 'hidden'}}], prepareRecordsOnly: false});

    const addPost = async (id: string, {withValue = false, metadata = {}}: {withValue?: boolean; metadata?: PostMetadata} = {}) => {
        if (withValue) {
            await operator.handlePropertyValues({
                values: [{id: `val-${id}`, field_id: field.id, target_id: id, target_type: 'post', group_id: groupId, value: 'hello', create_at: 1, update_at: 1, delete_at: 0}],
                prepareRecordsOnly: false,
            });
        }
        await operator.handlePosts({
            posts: [TestHelper.fakePost({id, channel_id: channelId, user_id: userId, message: 'a post', metadata})],
            order: [id],
            actionType: ActionType.POSTS.RECEIVED_NEW,
            prepareRecordsOnly: false,
        });
    };

    const renderOptions = (postId: string, sourceScreen: AvailableScreens = Screens.CHANNEL) => renderWithEverything(
        <PostOptions
            postId={postId}
            serverUrl={serverUrl}
            showAddReaction={true}
            sourceScreen={sourceScreen}
        />,
        {database, serverUrl},
    );

    beforeEach(async () => {
        jest.clearAllMocks();
        const server = await TestHelper.setupServerDatabase(serverUrl);
        database = server.database;
        operator = server.operator;
        channelId = TestHelper.basicChannel!.id;
        userId = TestHelper.basicUser!.id;

        await setAccessControlGroupId(serverUrl, groupId);
        await operator.handlePropertyFields({fields: [field], prepareRecordsOnly: false});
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

    it('should show "Attributes" for a post with values', async () => {
        await addPost('post-with-values', {withValue: true});

        renderOptions('post-with-values');

        expect(await screen.findByTestId('post_options.attributes.option')).toBeTruthy();
        expect(screen.getByText('Attributes')).toBeTruthy();
    });

    it.each([Screens.THREAD, Screens.PERMALINK])('should show "Attributes" in %s', async (sourceScreen) => {
        await addPost('post-with-values', {withValue: true});

        renderOptions('post-with-values', sourceScreen);

        expect(await screen.findByTestId('post_options.attributes.option')).toBeTruthy();
    });

    it('should show "Attributes" for a post the server could not load the values of', async () => {
        await addPost('unavailable-post', {metadata: {property_values_unavailable: true}});

        renderOptions('unavailable-post');

        expect(await screen.findByTestId('post_options.attributes.option')).toBeTruthy();
    });

    it('should not show "Attributes" for a post without values', async () => {
        await addPost('post-without-values');

        renderOptions('post-without-values');

        await waitFor(() => expect(screen.getByText('Copy Link')).toBeVisible());
        expect(screen.queryByTestId('post_options.attributes.option')).toBeNull();
    });

    it('should not show "Attributes" for a post whose only values are on hidden fields', async () => {
        await hideField();
        await addPost('post-with-hidden-values', {withValue: true});

        renderOptions('post-with-hidden-values');

        await waitFor(() => expect(screen.getByText('Copy Link')).toBeVisible());
        expect(screen.queryByTestId('post_options.attributes.option')).toBeNull();
    });

    it('should show "Attributes" for a post whose only values are on hidden fields when the server could not load them', async () => {
        await hideField();
        await addPost('hidden-unavailable-post', {withValue: true, metadata: {property_values_unavailable: true}});

        renderOptions('hidden-unavailable-post');

        expect(await screen.findByTestId('post_options.attributes.option')).toBeTruthy();
    });

    it('should not show "Attributes" while post attributes are off', async () => {
        await addPost('post-with-values', {withValue: true});
        await operator.handleConfigs({configs: [{id: 'FeatureFlagPostAttributes', value: 'false'}], configsToDelete: [], prepareRecordsOnly: false});

        renderOptions('post-with-values');

        await waitFor(() => expect(screen.getByText('Copy Link')).toBeVisible());
        expect(screen.queryByTestId('post_options.attributes.option')).toBeNull();
    });

    it.each([Screens.SEARCH, Screens.SAVED_MESSAGES, Screens.PINNED_MESSAGES])('should not show "Attributes" in %s', async (sourceScreen) => {
        await addPost('post-with-values', {withValue: true});

        renderOptions('post-with-values', sourceScreen);

        await waitFor(() => expect(screen.getByText('Copy Link')).toBeVisible());
        expect(screen.queryByTestId('post_options.attributes.option')).toBeNull();
    });

    it('should open the sheet of the post only once the options have closed', async () => {
        await addPost('post-with-values', {withValue: true});
        let finishDismiss: () => void = () => undefined;
        jest.mocked(dismissBottomSheet).mockReturnValueOnce(new Promise<void>((resolve) => {
            finishDismiss = resolve;
        }));

        renderOptions('post-with-values');
        fireEvent.press(await screen.findByTestId('post_options.attributes.option'));

        await waitFor(() => expect(dismissBottomSheet).toHaveBeenCalledTimes(1));
        expect(showPostAttributesSheet).not.toHaveBeenCalled();

        finishDismiss();
        await waitFor(() => expect(showPostAttributesSheet).toHaveBeenCalledWith('post-with-values'));
        expect(showPostAttributesSheet).toHaveBeenCalledTimes(1);
    });
});
