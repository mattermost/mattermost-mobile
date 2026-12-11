// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q, type Database} from '@nozbe/watermelondb';

import * as LocalChannel from '@actions/local/channel';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import DmGmAccessStore from '@store/dm_gm_access_store';
import EphemeralStore from '@store/ephemeral_store';
import {logDebug, logError} from '@utils/log';

import {fetchCategories} from './category';
import {fetchMissingDirectChannelsInfo, handleChannelAccessDenied} from './channel';
import {checkChannelAccess, reconcileChannelAccess, removeDeniedChannels} from './channel_access';
import {fetchRenderPermissions} from './render_permissions';

import type ServerDataOperator from '@database/operator/server_data_operator';

jest.mock('@utils/log');

jest.mock('./category', () => ({
    fetchCategories: jest.fn(),
}));

jest.mock('./channel', () => ({
    fetchMissingDirectChannelsInfo: jest.fn(),
    handleChannelAccessDenied: jest.fn(),
}));

jest.mock('./render_permissions', () => ({
    fetchRenderPermissions: jest.fn(),
}));

const mockClient = {
    getMyChannels: jest.fn(),
    getMyChannelMembers: jest.fn(),
    getChannel: jest.fn(),
    getMyChannelMember: jest.fn(),
};
const mockFetchCategories = jest.mocked(fetchCategories);
const mockDenied = jest.mocked(handleChannelAccessDenied);
const mockFetchDirectInfo = jest.mocked(fetchMissingDirectChannelsInfo);
const mockFetchRenderPermissions = jest.mocked(fetchRenderPermissions);

const serverUrl = 'baseHandler.test.com';
const teamId = 'teamid1';
const userId = 'userid1';

let database: Database;
let operator: ServerDataOperator;

const channel = (id: string, overrides: Partial<Channel> = {}): Channel => ({
    id,
    create_at: 0,
    update_at: 0,
    delete_at: 0,
    team_id: teamId,
    type: 'O',
    display_name: id,
    name: id,
    header: '',
    purpose: '',
    last_post_at: 0,
    total_msg_count: 0,
    extra_update_at: 0,
    creator_id: userId,
    shared: false,
    ...overrides,
} as Channel);

const membership = (channelId: string) => ({
    channel_id: channelId,
    user_id: userId,
    roles: '',
    last_viewed_at: 0,
    msg_count: 0,
    mention_count: 0,
    notify_props: {},
    last_update_at: 0,
} as unknown as ChannelMembership);

const category = (channelIds: string[]) => ({
    id: 'categoryid',
    team_id: teamId,
    type: 'channels',
    display_name: 'Channels',
    sorting: '',
    muted: false,
    collapsed: false,
    channel_ids: channelIds,
} as unknown as CategoryWithChannels);

const seed = async (channels: Channel[]) => {
    await operator.handleChannel({channels, prepareRecordsOnly: false});
    await operator.handleMyChannel({
        channels,
        myChannels: channels.map((c) => ({...membership(c.id), id: c.id})),
        prepareRecordsOnly: false,
    });
};

const storedChannelIds = async () => {
    const rows = await database.get('MyChannel').query().fetch();
    return rows.map((r) => r.id).sort();
};

const enableFeature = async (skuShortName = 'advanced', version = '12.2.0', channelPermissionActions = 'true') => {
    await operator.handleConfigs({
        configs: [
            {id: 'FeatureFlagPermissionPolicies', value: 'true'},
            {id: 'FeatureFlagChannelPermissionActions', value: channelPermissionActions},
            {id: 'EnableAttributeBasedAccessControl', value: 'true'},
            {id: 'Version', value: version},
        ],
        configsToDelete: [],
        prepareRecordsOnly: false,
    });
    await operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: skuShortName}}],
        prepareRecordsOnly: false,
    });
};

describe('channel access', () => {
    beforeAll(() => {
        (NetworkManager.getClient as jest.Mock) = jest.fn(() => mockClient);
    });

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        const serverDatabaseAndOperator = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        database = serverDatabaseAndOperator.database;
        operator = serverDatabaseAndOperator.operator;
        await operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_USER_ID, value: userId}, {id: SYSTEM_IDENTIFIERS.CURRENT_TEAM_ID, value: teamId}],
            prepareRecordsOnly: false,
        });
    });

    afterEach(async () => {
        EphemeralStore.clearPendingChannelAccessChecks(serverUrl);
        Object.values(mockClient).forEach((fn) => fn.mockReset());
        jest.mocked(logDebug).mockClear();
        jest.mocked(logError).mockClear();
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    describe('reconcileChannelAccess', () => {
        it('should return an error when the server database is missing', async () => {
            const {error} = await reconcileChannelAccess('foo');

            expect(error).toBeDefined();
            expect(mockClient.getMyChannels).not.toHaveBeenCalled();
        });

        it('should make no request while the feature is disabled', async () => {
            await seed([channel('channel1')]);

            await reconcileChannelAccess(serverUrl);

            expect(mockClient.getMyChannels).not.toHaveBeenCalled();
        });

        it('should make no request below an Enterprise Advanced license', async () => {
            await enableFeature('professional');

            await reconcileChannelAccess(serverUrl);

            expect(mockClient.getMyChannels).not.toHaveBeenCalled();
        });

        it('should make no request while the ChannelPermissionActions flag is off', async () => {
            await enableFeature('advanced', '12.2.0', 'false');
            await seed([channel('channel1')]);

            await reconcileChannelAccess(serverUrl);

            expect(mockClient.getMyChannels).not.toHaveBeenCalled();
            expect(await storedChannelIds()).toEqual(['channel1']);
        });

        it('should make no request on servers older than the channel read access version', async () => {
            await enableFeature('advanced', '12.1.0');

            await reconcileChannelAccess(serverUrl);

            expect(mockClient.getMyChannels).not.toHaveBeenCalled();
        });

        it('should purge a current-team channel missing from the channel list, fetching nothing else', async () => {
            await enableFeature();
            await seed([channel('channel1'), channel('channel2')]);
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1')]);

            await reconcileChannelAccess(serverUrl);

            expect(await storedChannelIds()).toEqual(['channel1']);
            expect(mockClient.getMyChannels).toHaveBeenCalledTimes(1);
            expect(mockClient.getMyChannels).toHaveBeenCalledWith(teamId);
            expect(mockClient.getMyChannelMembers).not.toHaveBeenCalled();
            expect(mockFetchCategories).not.toHaveBeenCalled();
            expect(mockDenied).not.toHaveBeenCalled();
        });

        it('should keep archived channels and other teams\' channels absent from the channel list', async () => {
            await enableFeature();
            await seed([
                channel('channel1'),
                channel('archived', {delete_at: 123}),
                channel('otherteam', {team_id: 'teamid2'}),
            ]);
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1')]);

            await reconcileChannelAccess(serverUrl);

            expect(await storedChannelIds()).toEqual(['archived', 'channel1', 'otherteam']);
        });

        it('should remove the DMs and GMs absent from the channel list', async () => {
            await enableFeature();
            await seed([
                channel('channel1'),
                channel('dm1', {type: 'D', team_id: ''}),
                channel('dm2', {type: 'D', team_id: ''}),
                channel('gm1', {type: 'G', team_id: ''}),
            ]);
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1'), channel('dm1', {type: 'D', team_id: ''})]);

            await reconcileChannelAccess(serverUrl);

            expect(await storedChannelIds()).toEqual(['channel1', 'dm1']);
            expect(mockClient.getMyChannelMembers).not.toHaveBeenCalled();
        });

        it('should restore a regained DM into the Direct Messages categories without fetching categories', async () => {
            await enableFeature();
            await operator.handleTeam({teams: [{id: teamId} as Team], prepareRecordsOnly: false});
            await operator.handleMyTeam({myTeams: [{id: teamId, roles: 'team_user'}], prepareRecordsOnly: false});
            await operator.handleCategories({
                categories: [{id: 'dmcategory', team_id: teamId, type: 'direct_messages'} as Category],
                prepareRecordsOnly: false,
            });
            await seed([channel('channel1')]);
            const dm = channel('dm1', {type: 'D', team_id: ''});
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1'), dm]);
            mockClient.getMyChannelMembers.mockResolvedValueOnce(['channel1', 'dm1'].map(membership));
            mockFetchDirectInfo.mockResolvedValueOnce({directChannels: [dm], users: []});
            const notifyRestored = jest.spyOn(DmGmAccessStore, 'notifyConversationsRestored');

            await reconcileChannelAccess(serverUrl);

            // A start check settled before the DM came back checks again.
            expect(notifyRestored).toHaveBeenCalledWith(serverUrl);
            notifyRestored.mockRestore();
            expect(mockFetchCategories).not.toHaveBeenCalled();
            expect(mockFetchDirectInfo).toHaveBeenCalledWith(serverUrl, [dm], undefined, 'username', undefined, true);
            expect(await storedChannelIds()).toEqual(['channel1', 'dm1']);
            const categoryChannels = await database.get('CategoryChannel').query().fetch();
            expect(categoryChannels.map((c) => c._raw)).toEqual([expect.objectContaining({category_id: 'dmcategory', channel_id: 'dm1'})]);
        });

        it('should leave the denied current channel to the shared denial handler', async () => {
            await enableFeature();
            await seed([channel('channel1'), channel('channel2'), channel('channel3')]);
            await operator.handleSystem({
                systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_CHANNEL_ID, value: 'channel2'}],
                prepareRecordsOnly: false,
            });
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1')]);

            await reconcileChannelAccess(serverUrl);

            expect(mockDenied).toHaveBeenCalledTimes(1);
            expect(mockDenied).toHaveBeenCalledWith(serverUrl, 'channel2');

            // channel2 is kicked and purged by the handler, which is mocked here.
            expect(await storedChannelIds()).toEqual(['channel1', 'channel2']);
        });

        it('should remove the other denied channels before kicking the denied current channel', async () => {
            await enableFeature();
            await seed([channel('channel1'), channel('channel2'), channel('channel3')]);
            await operator.handleSystem({
                systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_CHANNEL_ID, value: 'channel2'}],
                prepareRecordsOnly: false,
            });
            mockClient.getMyChannels.mockResolvedValueOnce([]);
            let storedAtKick: string[] = [];
            mockDenied.mockImplementationOnce(async () => {
                storedAtKick = await storedChannelIds();
                return {};
            });

            await reconcileChannelAccess(serverUrl);

            // Nothing but the open channel is left for a tablet kick to fall back to.
            expect(storedAtKick).toEqual(['channel2']);
        });

        it('should remove every stored team channel and conversation when the channel list response is empty', async () => {
            await enableFeature();
            await seed([
                channel('channel1'),
                channel('channel2'),
                channel('dmchannel', {type: 'D', team_id: ''}),
                channel('archived', {delete_at: 123}),
            ]);
            mockClient.getMyChannels.mockResolvedValueOnce([]);

            await reconcileChannelAccess(serverUrl);

            expect(await storedChannelIds()).toEqual(['archived']);
            expect(mockClient.getMyChannelMembers).not.toHaveBeenCalled();
        });

        it('should keep a channel joined while the channel list request is in flight', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            mockClient.getMyChannels.mockImplementationOnce(async () => {
                await seed([channel('joined')]);
                return [channel('channel1')];
            });

            await reconcileChannelAccess(serverUrl);

            expect(await storedChannelIds()).toEqual(['channel1', 'joined']);
        });

        it('should not restore a channel left while the channel list request is in flight', async () => {
            await enableFeature();
            await seed([channel('channel1'), channel('left')]);
            mockClient.getMyChannels.mockImplementationOnce(async () => {
                await LocalChannel.removeCurrentUserFromChannel(serverUrl, 'left');
                return [channel('channel1'), channel('left')];
            });

            await reconcileChannelAccess(serverUrl);

            expect(await storedChannelIds()).toEqual(['channel1']);
            expect(mockClient.getMyChannelMembers).not.toHaveBeenCalled();
        });

        it('should change nothing when the channel list request fails', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            mockClient.getMyChannels.mockRejectedValueOnce(new Error('network'));

            const {error} = await reconcileChannelAccess(serverUrl);

            // Reported, so a caller relying on the outcome asks again.
            expect(error).toBeDefined();
            expect(await storedChannelIds()).toEqual(['channel1']);
            expect(logDebug).toHaveBeenCalledWith('error on checkTeam', expect.any(String));
            expect(logError).not.toHaveBeenCalled();
        });

        it('should log an error when the run fails outside a request', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            jest.mocked(NetworkManager.getClient).mockImplementationOnce(() => {
                throw new Error('no client');
            });

            await reconcileChannelAccess(serverUrl);

            expect(logError).toHaveBeenCalledWith('error on reconcileChannelAccess', expect.any(String));
            expect(await storedChannelIds()).toEqual(['channel1']);
        });

        it('should restore regained channels with one memberships request, ignoring archived memberships', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            mockClient.getMyChannels.mockResolvedValueOnce(['channel1', 'regained1', 'regained2'].map((id) => channel(id)));
            mockClient.getMyChannelMembers.mockResolvedValueOnce(['channel1', 'regained1', 'regained2', 'archived'].map(membership));
            mockFetchCategories.mockResolvedValueOnce({categories: [category(['channel1', 'regained1', 'regained2'])]});

            await reconcileChannelAccess(serverUrl);

            expect(mockClient.getChannel).not.toHaveBeenCalled();
            expect(mockClient.getMyChannelMembers).toHaveBeenCalledTimes(1);
            expect(mockClient.getMyChannelMembers).toHaveBeenCalledWith(teamId);
            expect(mockFetchCategories).toHaveBeenCalledTimes(1);
            expect(mockFetchCategories).toHaveBeenCalledWith(serverUrl, teamId, false, true);
            expect(await storedChannelIds()).toEqual(['channel1', 'regained1', 'regained2']);
        });

        it('should still purge denied channels when the memberships request for a restore fails', async () => {
            await enableFeature();
            await seed([channel('channel1'), channel('channel2')]);
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1'), channel('regained')]);
            mockClient.getMyChannelMembers.mockRejectedValueOnce(new Error('network'));
            const notifyRestored = jest.spyOn(DmGmAccessStore, 'notifyConversationsRestored');

            const {error} = await reconcileChannelAccess(serverUrl);

            expect(error).toBeDefined();
            expect(mockFetchCategories).not.toHaveBeenCalled();
            expect(await storedChannelIds()).toEqual(['channel1']);
            expect(notifyRestored).not.toHaveBeenCalled();
            notifyRestored.mockRestore();
        });

        it('should prepare each category link once when the fetched categories list a restored DM', async () => {
            await enableFeature();
            await operator.handleTeam({teams: [{id: teamId} as Team], prepareRecordsOnly: false});
            await operator.handleMyTeam({myTeams: [{id: teamId, roles: 'team_user'}], prepareRecordsOnly: false});
            await operator.handleCategories({
                categories: [{id: 'dmcategory', team_id: teamId, type: 'direct_messages'} as Category],
                prepareRecordsOnly: false,
            });
            await seed([channel('channel1')]);
            const dm = channel('dm1', {type: 'D', team_id: ''});
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1'), channel('regained'), dm]);
            mockClient.getMyChannelMembers.mockResolvedValueOnce(['channel1', 'regained', 'dm1'].map(membership));
            mockFetchDirectInfo.mockResolvedValueOnce({directChannels: [dm], users: []});
            mockFetchCategories.mockResolvedValueOnce({categories: [
                category(['channel1', 'regained']),
                {...category(['dm1']), id: 'dmcategory', type: 'direct_messages', display_name: 'Direct Messages'},
            ]});

            const {error} = await reconcileChannelAccess(serverUrl);

            expect(error).toBeUndefined();
            expect(await storedChannelIds()).toEqual(['channel1', 'dm1', 'regained']);
            const dmLinks = await database.get('CategoryChannel').query(Q.where('channel_id', 'dm1')).fetch();
            expect(dmLinks.map((c) => c._raw)).toEqual([expect.objectContaining({category_id: 'dmcategory', channel_id: 'dm1'})]);
        });

        it('should report a failed categories request, still restoring the regained DM', async () => {
            await enableFeature();
            await operator.handleTeam({teams: [{id: teamId} as Team], prepareRecordsOnly: false});
            await operator.handleMyTeam({myTeams: [{id: teamId, roles: 'team_user'}], prepareRecordsOnly: false});
            await operator.handleCategories({
                categories: [{id: 'dmcategory', team_id: teamId, type: 'direct_messages'} as Category],
                prepareRecordsOnly: false,
            });
            await seed([channel('channel1')]);
            const dm = channel('dm1', {type: 'D', team_id: ''});
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1'), channel('regained'), dm]);
            mockClient.getMyChannelMembers.mockResolvedValueOnce(['channel1', 'regained', 'dm1'].map(membership));
            mockFetchDirectInfo.mockResolvedValueOnce({directChannels: [dm], users: []});
            mockFetchCategories.mockResolvedValueOnce({error: new Error('network')});

            const {error} = await reconcileChannelAccess(serverUrl);

            // The team channel waits for a later run, which the error asks for.
            expect(error).toBeDefined();
            expect(await storedChannelIds()).toEqual(['channel1', 'dm1']);
        });

        it('should store no category link and announce nothing when the restored DM cannot be prepared', async () => {
            await enableFeature();
            await operator.handleTeam({teams: [{id: teamId} as Team], prepareRecordsOnly: false});
            await operator.handleMyTeam({myTeams: [{id: teamId, roles: 'team_user'}], prepareRecordsOnly: false});
            await operator.handleCategories({
                categories: [{id: 'dmcategory', team_id: teamId, type: 'direct_messages'} as Category],
                prepareRecordsOnly: false,
            });
            await seed([channel('channel1')]);
            const dm = channel('dm1', {type: 'D', team_id: ''});
            mockClient.getMyChannels.mockResolvedValueOnce([channel('channel1'), dm]);
            mockClient.getMyChannelMembers.mockResolvedValueOnce(['channel1', 'dm1'].map(membership));
            mockFetchDirectInfo.mockResolvedValueOnce({directChannels: [dm], users: []});
            const storeChannels = jest.spyOn(LocalChannel, 'storeAllMyChannels').mockResolvedValueOnce({error: new Error('prepare'), models: undefined});
            const notifyRestored = jest.spyOn(DmGmAccessStore, 'notifyConversationsRestored');

            const {error} = await reconcileChannelAccess(serverUrl);

            expect(error).toBeDefined();
            expect(notifyRestored).not.toHaveBeenCalled();
            notifyRestored.mockRestore();
            storeChannels.mockRestore();
            expect(await storedChannelIds()).toEqual(['channel1']);
            expect(await database.get('CategoryChannel').query().fetchCount()).toBe(0);
        });

        it('should restore a DM listed by two teams in one run once', async () => {
            const otherTeamId = 'teamid2';
            await enableFeature();
            await operator.handleTeam({teams: [{id: teamId} as Team, {id: otherTeamId} as Team], prepareRecordsOnly: false});
            await operator.handleMyTeam({myTeams: [{id: teamId, roles: 'team_user'}, {id: otherTeamId, roles: 'team_user'}], prepareRecordsOnly: false});
            await operator.handleCategories({
                categories: [
                    {id: 'dmcategory', team_id: teamId, type: 'direct_messages'} as Category,
                    {id: 'dmcategory2', team_id: otherTeamId, type: 'direct_messages'} as Category,
                ],
                prepareRecordsOnly: false,
            });
            await seed([channel('channel1'), channel('channel2', {team_id: otherTeamId})]);
            const dm = channel('dm1', {type: 'D', team_id: ''});
            const regained = channel('regained', {team_id: otherTeamId});
            mockClient.getMyChannels.mockImplementation((id: string) => Promise.resolve(id === teamId ? [channel('channel1'), dm] : [channel('channel2', {team_id: otherTeamId}), regained, dm]));
            mockClient.getMyChannelMembers.mockResolvedValue(['channel1', 'channel2', 'regained', 'dm1'].map(membership));
            mockFetchDirectInfo.mockResolvedValue({directChannels: [dm], users: []});

            // The other team's fetched categories list the DM too.
            mockFetchCategories.mockResolvedValueOnce({categories: [
                {...category(['channel2', 'regained']), id: 'categoryid2', team_id: otherTeamId},
                {...category(['dm1']), id: 'dmcategory2', team_id: otherTeamId, type: 'direct_messages', display_name: 'Direct Messages'},
            ]});

            // A team switch while a run was in progress leaves both teams to check in one pass.
            EphemeralStore.addPendingChannelAccessCheck(serverUrl, {teamId: otherTeamId});
            const {error} = await reconcileChannelAccess(serverUrl);

            expect(error).toBeUndefined();
            expect(mockClient.getMyChannels).toHaveBeenCalledTimes(2);
            expect(mockFetchDirectInfo).toHaveBeenCalledTimes(1);
            expect(await storedChannelIds()).toEqual(['channel1', 'channel2', 'dm1', 'regained']);
            const dmLinks = await database.get('CategoryChannel').query(Q.where('channel_id', 'dm1')).fetch();
            expect(dmLinks.map((c) => c._raw).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
                expect.objectContaining({category_id: 'dmcategory', channel_id: 'dm1'}),
                expect.objectContaining({category_id: 'dmcategory2', channel_id: 'dm1'}),
            ]);
        });

        it('should coalesce a burst of policy events into one trailing run', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            mockClient.getMyChannels.mockResolvedValue([channel('channel1')]);

            await Promise.all([
                reconcileChannelAccess(serverUrl),
                reconcileChannelAccess(serverUrl),
                reconcileChannelAccess(serverUrl),
                reconcileChannelAccess(serverUrl),
                reconcileChannelAccess(serverUrl),
            ]);

            // The first pass, and at most one trailing pass for the work that arrived during it.
            expect(mockClient.getMyChannels.mock.calls.length).toBeGreaterThanOrEqual(1);
            expect(mockClient.getMyChannels.mock.calls.length).toBeLessThanOrEqual(2);
        });
    });

    describe('removeDeniedChannels', () => {
        it('should remove the given channels, kicking the current one last through the denial handler', async () => {
            await seed([channel('channel1'), channel('dm1', {type: 'D', team_id: ''}), channel('gm1', {type: 'G', team_id: ''})]);
            await operator.handleSystem({
                systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_CHANNEL_ID, value: 'dm1'}],
                prepareRecordsOnly: false,
            });

            await removeDeniedChannels(serverUrl, operator, ['dm1', 'gm1']);

            expect(await storedChannelIds()).toEqual(['channel1', 'dm1']);
            expect(mockDenied).toHaveBeenCalledTimes(1);
            expect(mockDenied).toHaveBeenCalledWith(serverUrl, 'dm1');
        });
    });

    describe('checkChannelAccess', () => {
        it('should re-check a stored channel through its render decision', async () => {
            await enableFeature();
            await seed([channel('channel1')]);

            await checkChannelAccess(serverUrl, 'channel1');

            expect(mockFetchRenderPermissions).toHaveBeenCalledWith(serverUrl, 'channel1');
            expect(mockClient.getChannel).not.toHaveBeenCalled();
        });

        it('should restore an unstored channel that is accessible again', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            mockClient.getChannel.mockResolvedValueOnce(channel('channel2'));
            mockClient.getMyChannelMember.mockResolvedValueOnce(membership('channel2'));
            mockFetchCategories.mockResolvedValueOnce({categories: [category(['channel1', 'channel2'])]});

            await checkChannelAccess(serverUrl, 'channel2');

            expect(mockFetchRenderPermissions).not.toHaveBeenCalled();
            expect(await storedChannelIds()).toEqual(['channel1', 'channel2']);
        });

        it('should leave an unstored channel that is still denied', async () => {
            await enableFeature();
            await seed([channel('channel1')]);
            mockClient.getChannel.mockRejectedValueOnce(Object.assign(new Error('denied'), {status_code: 403}));
            mockClient.getMyChannelMember.mockResolvedValueOnce(membership('channel2'));

            await checkChannelAccess(serverUrl, 'channel2');

            expect(mockFetchCategories).not.toHaveBeenCalled();
            expect(await storedChannelIds()).toEqual(['channel1']);
        });
    });
});
