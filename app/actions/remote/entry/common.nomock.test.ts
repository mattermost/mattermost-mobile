// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DeviceEventEmitter} from 'react-native';

import {fetchMyPreferences} from '@actions/remote/preference';
import {fetchConfigAndLicense} from '@actions/remote/systems';
import {fetchMyTeams} from '@actions/remote/team';
import {fetchMe} from '@actions/remote/user';
import {Events, Screens} from '@constants';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {getCurrentChannelId, setCurrentTeamAndChannelId} from '@queries/servers/system';
import {NavigationStore} from '@store/navigation_store';
import TestHelper from '@test/test_helper';

import {entry, handleEntryAfterLoadNavigation} from './common';

import type {Database} from '@nozbe/watermelondb';

jest.mock('@actions/remote/systems');
jest.mock('@actions/remote/preference');
jest.mock('@actions/remote/team');
jest.mock('@actions/remote/user');

const serverUrl = 'https://entry.nomock.test.com';

// Runs entry and the post-entry navigation the same way doReconnect does, for the open channel.
async function reconnect() {
    const teamId = TestHelper.basicTeam!.id;
    const channelId = TestHelper.basicChannel!.id;
    const entryData = await entry(serverUrl, teamId, channelId);
    if (!('error' in entryData)) {
        await handleEntryAfterLoadNavigation(
            serverUrl, entryData.teamData.memberships || [], entryData.chData?.memberships || [],
            teamId, channelId, entryData.initialTeamId, entryData.initialChannelId, entryData.gmConverted,
        );
    }
    return entryData;
}

describe('reconnect entry with the channel screen open', () => {
    let database: Database;
    let mockClient: Record<string, jest.Mock>;
    const onLeaveChannel = jest.fn();
    let leaveChannelListener: ReturnType<typeof DeviceEventEmitter.addListener>;

    beforeEach(async () => {
        ({database} = await TestHelper.setupServerDatabase(serverUrl));
        await DatabaseManager.updateServerIdentifier(serverUrl, 'server-identifier');
        await DatabaseManager.setActiveServerDatabase(serverUrl);
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await setCurrentTeamAndChannelId(operator, TestHelper.basicTeam!.id, TestHelper.basicChannel!.id);

        jest.spyOn(NavigationStore, 'getScreensInStack').mockReturnValue([Screens.HOME, Screens.CHANNEL]);

        mockClient = {
            getMyChannels: jest.fn(),
            getMyChannelMembers: jest.fn(),
            getCategories: jest.fn().mockResolvedValue({categories: [], order: []}),
            getRolesByNames: jest.fn().mockResolvedValue([]),
        };
        NetworkManager.getClient = jest.fn().mockReturnValue(mockClient);

        jest.mocked(fetchConfigAndLicense).mockResolvedValue({config: {Version: '12.0.0'} as ClientConfig, license: {} as ClientLicense});
        jest.mocked(fetchMyPreferences).mockResolvedValue({preferences: []});
        jest.mocked(fetchMyTeams).mockResolvedValue({teams: [TestHelper.basicTeam!], memberships: [TestHelper.basicTeamMember!]});
        jest.mocked(fetchMe).mockResolvedValue({user: TestHelper.basicUser!});

        leaveChannelListener = DeviceEventEmitter.addListener(Events.LEAVE_CHANNEL, onLeaveChannel);
    });

    afterEach(async () => {
        leaveChannelListener.remove();
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should keep the channel open and not report a removal when fetching the channels fails', async () => {
        const networkError = new Error('Network fetch timeout');
        mockClient.getMyChannels.mockRejectedValue(networkError);
        mockClient.getMyChannelMembers.mockRejectedValue(networkError);

        const result = await reconnect();

        expect(result).toEqual({error: networkError});
        expect(onLeaveChannel).not.toHaveBeenCalled();
        expect(await getCurrentChannelId(database)).toBe(TestHelper.basicChannel!.id);
    });

    it('should report a removal when the fetched channels no longer include the open channel', async () => {
        mockClient.getMyChannels.mockResolvedValue([]);
        mockClient.getMyChannelMembers.mockResolvedValue([]);

        await reconnect();

        expect(onLeaveChannel).toHaveBeenCalledTimes(1);
        expect(onLeaveChannel).toHaveBeenCalledWith(TestHelper.basicChannel!.display_name);
        expect(await getCurrentChannelId(database)).toBe('');
    });
});
