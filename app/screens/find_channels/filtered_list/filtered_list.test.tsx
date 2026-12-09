// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent} from '@testing-library/react-native';
import React from 'react';
import {makeMutable} from 'react-native-reanimated';

import {switchToChannelById} from '@actions/remote/channel';
import {Preferences} from '@constants';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {getChannelById} from '@queries/servers/channel';
import {queryPreferencesByCategoryAndName} from '@queries/servers/preference';
import {renderWithEverything, waitFor} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';
import {getDirectChannelName} from '@utils/channel';

import FilteredList from './filtered_list';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';
import type ChannelModel from '@typings/database/models/servers/channel';

jest.mock('@actions/remote/channel', () => ({
    joinChannelIfNeeded: jest.fn(),
    makeDirectChannel: jest.fn(),
    searchAllChannels: jest.fn().mockResolvedValue({channels: []}),
    switchToChannelById: jest.fn(),
}));

jest.mock('@actions/remote/user', () => ({
    ...jest.requireActual('@actions/remote/user'),
    searchProfiles: jest.fn(),
}));

const serverUrl = 'https://appv1.mattermost.com';
const teammateId = 'teammateid';
const dmChannelId = 'dmchannelid';

describe('screens/find_channels/filtered_list', () => {
    let database: Database;
    let operator: ServerDataOperator;
    let dmChannel: ChannelModel;
    const savePreferences = jest.fn();

    const getShowPreference = async () => {
        const prefs = await queryPreferencesByCategoryAndName(database, Preferences.CATEGORIES.DIRECT_CHANNEL_SHOW, teammateId).fetch();
        return prefs[0]?.value;
    };

    beforeEach(async () => {
        ({database, operator} = await TestHelper.setupServerDatabase(serverUrl));
        jest.spyOn(NetworkManager, 'getClient').mockReturnValue({savePreferences} as unknown as ReturnType<typeof NetworkManager.getClient>);

        const currentUserId = TestHelper.basicUser!.id;
        const channel = TestHelper.fakeChannel({id: dmChannelId, name: getDirectChannelName(currentUserId, teammateId), display_name: 'teammate', team_id: '', type: 'D'});
        await operator.handleChannel({channels: [channel], prepareRecordsOnly: false});
        await operator.handleMyChannel({
            channels: [channel],
            myChannels: [TestHelper.fakeMyChannel({channel_id: dmChannelId, user_id: currentUserId})],
            prepareRecordsOnly: false,
        });
        await operator.handlePreferences({
            preferences: [{user_id: currentUserId, category: Preferences.CATEGORIES.DIRECT_CHANNEL_SHOW, name: teammateId, value: 'false'}],
            prepareRecordsOnly: false,
        });
        dmChannel = (await getChannelById(database, dmChannelId))!;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('reopens a closed DM picked from the search results', async () => {
        const close = jest.fn().mockResolvedValue(undefined);
        const {getByTestId} = renderWithEverything(
            <FilteredList
                archivedChannels={[]}
                close={close}
                channelsMatch={[]}
                channelsMatchStart={[dmChannel]}
                currentTeamId={TestHelper.basicTeam!.id}
                isCRTEnabled={false}
                keyboardHeight={makeMutable(0)}
                loading={false}
                onLoading={jest.fn()}
                restrictDirectMessage={false}
                showTeamName={false}
                teamIds={new Set([TestHelper.basicTeam!.id])}
                teammateDisplayNameSetting='username'
                term='team'
                usersMatch={[]}
                usersMatchStart={[]}
                testID='find_channels.filtered_list'
            />,
            {database, serverUrl},
        );

        fireEvent.press(getByTestId(`find_channels.filtered_list.channel_item.${dmChannel.name}`));

        await waitFor(async () => expect(await getShowPreference()).toBe('true'));
        expect(savePreferences).toHaveBeenCalledWith(
            TestHelper.basicUser!.id,
            expect.arrayContaining([{user_id: TestHelper.basicUser!.id, category: Preferences.CATEGORIES.DIRECT_CHANNEL_SHOW, name: teammateId, value: 'true'}]),
            undefined,
        );
        expect(close).toHaveBeenCalled();
        expect(switchToChannelById).toHaveBeenCalledWith(serverUrl, dmChannelId);
    });
});
