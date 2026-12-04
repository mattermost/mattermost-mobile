// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DmGmAction} from '@constants/access_control';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import DmGmAccessStore from '@store/dm_gm_access_store';
import {logDebug} from '@utils/log';

import {reconcileChannelAccess, removeDeniedChannels} from './channel_access';
import {fetchDmGmAccess, fetchDmGmDecisionsIfNeeded} from './dm_gm_access';

import type ServerDataOperator from '@database/operator/server_data_operator';

jest.mock('@utils/log');

jest.mock('./channel_access', () => ({
    reconcileChannelAccess: jest.fn(),
    removeDeniedChannels: jest.fn(),
}));

const serverUrl = 'dm-gm-access.test.com';
const teamId = 'teamid1';
let operator: ServerDataOperator;

const mockClient = {
    searchDmGmDecisions: jest.fn(),
};

const readAnswer = (decision: RenderPermissionDecision): ActionSearchResponse => ({
    resource: {type: 'permission', id: ''},
    results: [],
    decisions: {[DmGmAction.ReadAccess]: decision},
});
const allowed = readAnswer({allowed: true, evaluated: true});
const denied = readAnswer({allowed: false, evaluated: true});
const perConversation = readAnswer({allowed: true, evaluated: true, depends_on_other_users: true});

const enableFeature = async (version = '12.2.0') => {
    await operator.handleConfigs({
        configs: [
            {id: 'FeatureFlagPermissionPolicies', value: 'true'},
            {id: 'FeatureFlagChannelPermissionActions', value: 'true'},
            {id: 'EnableAttributeBasedAccessControl', value: 'true'},
            {id: 'Version', value: version},
        ],
        configsToDelete: [],
        prepareRecordsOnly: false,
    });
    await operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: 'advanced'}}],
        prepareRecordsOnly: false,
    });
};

const channel = (id: string, overrides: Partial<Channel>) => ({id, team_id: '', type: 'D', delete_at: 0, display_name: '', name: id, ...overrides} as Channel);

const seed = async (channels: Channel[]) => {
    await operator.handleChannel({channels, prepareRecordsOnly: false});
    await operator.handleMyChannel({
        channels,
        myChannels: channels.map((c) => ({id: c.id, channel_id: c.id, user_id: 'userid1', roles: ''} as unknown as ChannelMembership)),
        prepareRecordsOnly: false,
    });
};

describe('fetchDmGmAccess', () => {
    beforeAll(() => {
        (NetworkManager.getClient as jest.Mock) = jest.fn(() => mockClient);
    });

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
    });

    afterEach(async () => {
        mockClient.searchDmGmDecisions.mockReset();
        DmGmAccessStore.removeServer(serverUrl);
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should make no request while channel access is not enforced', async () => {
        const result = await fetchDmGmAccess(serverUrl);

        expect(result).toEqual({});
        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });

    it('should make no request on servers older than the direct and group message access version', async () => {
        await enableFeature('12.1.0');

        await fetchDmGmAccess(serverUrl);

        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });

    it('should share one request between concurrent calls', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValue(perConversation);

        await Promise.all([fetchDmGmAccess(serverUrl), fetchDmGmAccess(serverUrl)]);

        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(1);
    });

    it('should remove every stored conversation, archived ones too, without a list request when denied everywhere', async () => {
        await enableFeature();
        await seed([
            channel('channel1', {team_id: teamId, type: 'O'}),
            channel('dm1', {}),
            channel('gm1', {type: 'G', delete_at: 123}),
        ]);
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(denied);

        const result = await fetchDmGmAccess(serverUrl);

        expect(result).toEqual({decisions: denied.decisions});
        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({decisions: denied.decisions});
        expect(removeDeniedChannels).toHaveBeenCalledTimes(1);
        expect(jest.mocked(removeDeniedChannels).mock.calls[0][2].sort()).toEqual(['dm1', 'gm1']);
        expect(reconcileChannelAccess).not.toHaveBeenCalled();
    });

    it('should reconcile the channel list when each conversation decides for itself', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(perConversation);

        const result = await fetchDmGmAccess(serverUrl);

        expect(result).toEqual({decisions: perConversation.decisions, reconciled: true});
        expect(reconcileChannelAccess).toHaveBeenCalledWith(serverUrl);
        expect(removeDeniedChannels).not.toHaveBeenCalled();
    });

    it('should reconcile the channel list when allowed after being anything else, and not when it stays allowed', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(denied).mockResolvedValueOnce(allowed).mockResolvedValueOnce(allowed);

        await fetchDmGmAccess(serverUrl);
        const restored = await fetchDmGmAccess(serverUrl);
        const unchanged = await fetchDmGmAccess(serverUrl);

        expect(restored.reconciled).toBe(true);
        expect(unchanged.reconciled).toBeUndefined();
        expect(reconcileChannelAccess).toHaveBeenCalledTimes(1);
    });

    it('should act on nothing for a fail-closed evaluation error', async () => {
        await enableFeature();
        await seed([channel('dm1', {})]);
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(readAnswer({allowed: false, evaluated: true, reason: 'restricted_by_policy'}));

        await fetchDmGmAccess(serverUrl);

        expect(removeDeniedChannels).not.toHaveBeenCalled();
        expect(reconcileChannelAccess).not.toHaveBeenCalled();
    });

    it('should keep the previous answer when the request fails', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(perConversation).mockRejectedValueOnce(new Error('network'));

        await fetchDmGmAccess(serverUrl);
        const {error} = await fetchDmGmAccess(serverUrl);

        expect(error).toBeDefined();
        expect(logDebug).toHaveBeenCalledWith('error on fetchDmGmAccess', expect.any(String));
        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({decisions: perConversation.decisions});
    });

    it('should not act on an answer evaluated before a policy change', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockImplementationOnce(async () => {
            DmGmAccessStore.expireServer(serverUrl);
            return denied;
        });

        await fetchDmGmAccess(serverUrl);

        expect(DmGmAccessStore.getEntry(serverUrl)).toBeUndefined();
        expect(removeDeniedChannels).not.toHaveBeenCalled();
    });
});

describe('fetchDmGmDecisionsIfNeeded', () => {
    beforeAll(() => {
        (NetworkManager.getClient as jest.Mock) = jest.fn(() => mockClient);
    });

    afterEach(() => {
        mockClient.searchDmGmDecisions.mockReset();
        DmGmAccessStore.removeServer(serverUrl);
    });

    it('should store the answer without acting on it when none is current', async () => {
        mockClient.searchDmGmDecisions.mockResolvedValue(denied);

        await fetchDmGmDecisionsIfNeeded(serverUrl);

        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({decisions: denied.decisions});
        expect(removeDeniedChannels).not.toHaveBeenCalled();
    });

    it('should make no request while the stored answer is current', async () => {
        const claim = DmGmAccessStore.startFetch(serverUrl)!;
        DmGmAccessStore.finishFetch(serverUrl, claim, {decisions: allowed.decisions});

        await fetchDmGmDecisionsIfNeeded(serverUrl);

        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });
});
