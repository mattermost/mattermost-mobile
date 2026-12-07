// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {screen, waitFor} from '@testing-library/react-native';
import React from 'react';

import {Screens} from '@constants';
import Permissions from '@constants/permissions';
import DatabaseManager from '@database/manager';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import PostDraft from './index';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';

const serverUrl = 'https://post-draft.community.mattermost.com';

jest.mock('./draft_handler', () => {
    const MockReact = require('react');
    const {View} = require('react-native');
    return () => MockReact.createElement(View, {testID: 'post_draft.draft_handler'});
});

jest.mock('@hooks/render_permissions', () => ({
    useFetchRenderPermissions: jest.fn(),
}));

jest.mock('@hooks/header', () => ({
    useDefaultHeaderHeight: jest.fn(() => 0),
}));

jest.mock('@hooks/autocomplete', () => ({
    useAutocompleteDefaultAnimatedValues: jest.fn(() => [{value: 0}, {value: 0}]),
}));

const READ_ONLY_TEXT = 'This channel is read-only.';
const REPLY_ONLY_TEXT = 'You can reply in threads in this channel';

describe('components/post_draft', () => {
    let database: Database;
    let operator: ServerDataOperator;

    const setMemberRoles = (roles: string) => operator.handleMyChannel({
        channels: [TestHelper.basicChannel!],
        myChannels: [{...TestHelper.basicMyChannel!, id: TestHelper.basicChannel!.id, roles}],
        prepareRecordsOnly: false,
    });

    const renderPostDraft = (rootId?: string) => {
        return renderWithEverything(
            <PostDraft
                testID='post_draft'
                channelId={TestHelper.basicChannel!.id}
                rootId={rootId}
                serverUrl={serverUrl}
                containerHeight={0}
                isChannelScreen={true}
                location={rootId ? Screens.THREAD : Screens.CHANNEL}
            />,
            {database, serverUrl},
        );
    };

    beforeAll(async () => {
        const server = await TestHelper.setupServerDatabase(serverUrl);
        database = server.database;
        operator = server.operator;

        await operator.handleUsers({users: [{...TestHelper.basicUser!, roles: 'system_user', update_at: Date.now() + 1000}], prepareRecordsOnly: false});
        await operator.handleMyTeam({myTeams: [{id: TestHelper.basicTeam!.id, roles: 'team_user'}], prepareRecordsOnly: false});
        await operator.handleRole({
            roles: [
                TestHelper.fakeRole({id: TestHelper.basicRoles!.system_user.id, name: 'system_user', permissions: [Permissions.READ_CHANNEL]}),
                TestHelper.fakeRole({id: TestHelper.basicRoles!.team_user.id, name: 'team_user', permissions: []}),
                TestHelper.fakeRole({
                    id: TestHelper.basicRoles!.channel_user.id,
                    name: 'channel_user',
                    permissions: [Permissions.CREATE_POST, Permissions.CREATE_POST_REPLY],
                }),
                TestHelper.fakeRole({id: 'channel_commenter', name: 'channel_commenter', permissions: [Permissions.CREATE_POST_REPLY]}),
                TestHelper.fakeRole({id: 'channel_read_only', name: 'channel_read_only', permissions: [Permissions.READ_CHANNEL]}),
            ],
            prepareRecordsOnly: false,
        });
    });

    afterAll(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should show the composer to a regular member in the channel and in a thread', async () => {
        await setMemberRoles('channel_user');

        renderPostDraft();
        await waitFor(() => expect(screen.getByTestId('post_draft.draft_handler')).toBeVisible());
        expect(screen.queryByTestId('post_draft.read_only')).toBeNull();
        screen.unmount();

        renderPostDraft('root1');
        await waitFor(() => expect(screen.getByTestId('post_draft.draft_handler')).toBeVisible());
    });

    it('should show the reply-only bar to a commenter in the channel', async () => {
        await setMemberRoles('channel_commenter');

        renderPostDraft();

        await waitFor(() => expect(screen.getByText(REPLY_ONLY_TEXT)).toBeVisible());
        expect(screen.queryByTestId('post_draft.draft_handler')).toBeNull();
        expect(screen.queryByText(READ_ONLY_TEXT)).toBeNull();
    });

    it('should show an enabled composer to a commenter in a thread', async () => {
        await setMemberRoles('channel_commenter');

        renderPostDraft('root1');

        await waitFor(() => expect(screen.getByTestId('post_draft.draft_handler')).toBeVisible());
        expect(screen.queryByText(REPLY_ONLY_TEXT)).toBeNull();
        expect(screen.queryByText(READ_ONLY_TEXT)).toBeNull();
    });

    it('should show the read-only bar to a read-only member in the channel and in a thread', async () => {
        await setMemberRoles('channel_read_only');

        renderPostDraft();
        await waitFor(() => expect(screen.getByText(READ_ONLY_TEXT)).toBeVisible());
        expect(screen.queryByText(REPLY_ONLY_TEXT)).toBeNull();
        expect(screen.queryByTestId('post_draft.draft_handler')).toBeNull();
        screen.unmount();

        renderPostDraft('root1');
        await waitFor(() => expect(screen.getByText(READ_ONLY_TEXT)).toBeVisible());
        expect(screen.queryByText(REPLY_ONLY_TEXT)).toBeNull();
        expect(screen.queryByTestId('post_draft.draft_handler')).toBeNull();
    });
});
