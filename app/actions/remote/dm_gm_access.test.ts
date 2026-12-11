// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {waitFor} from '@testing-library/react-native';

import {DmGmAction} from '@constants/access_control';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import DmGmAccessStore, {DmGmScope} from '@store/dm_gm_access_store';
import {getGroupChannelName} from '@utils/channel';
import {DmGmStartDecision, StartDenial} from '@utils/dm_gm_start';
import {logDebug} from '@utils/log';

import {reconcileChannelAccess, removeDeniedChannels} from './channel_access';
import {fetchDmGmAccess, fetchDmGmDecisionsAfterSync, fetchDmGmDecisionsIfNeeded, fetchDmGmStartDecision, getDmGmStartDenial} from './dm_gm_access';

import type ServerDataOperator from '@database/operator/server_data_operator';

jest.mock('@utils/log');

jest.mock('./channel_access', () => ({
    reconcileChannelAccess: jest.fn().mockResolvedValue({}),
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

    it('should run concurrent calls one after the other, so an older answer never lands after a newer one', async () => {
        await enableFeature();
        await seed([channel('dm1', {})]);
        let finishReconcile = () => {};
        jest.mocked(reconcileChannelAccess).mockImplementationOnce(() => new Promise((resolve) => {
            finishReconcile = () => resolve({});
        }));
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(allowed).mockResolvedValueOnce(denied);

        const older = fetchDmGmAccess(serverUrl);
        const newer = fetchDmGmAccess(serverUrl);
        await waitFor(() => expect(reconcileChannelAccess).toHaveBeenCalledTimes(1));

        // The newer call has not asked yet: it waits for the older one to apply its answer.
        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(1);
        finishReconcile();
        await Promise.all([older, newer]);

        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(2);
        expect(removeDeniedChannels).toHaveBeenCalledTimes(1);
        expect(DmGmAccessStore.getAppliedReadScope(serverUrl)).toBe(DmGmScope.Denied);
    });

    it('should apply an allowed answer again after a reconciliation that did not finish', async () => {
        await enableFeature();
        jest.mocked(reconcileChannelAccess).mockResolvedValueOnce({error: new Error('network')});
        mockClient.searchDmGmDecisions.mockResolvedValue(allowed);

        const failed = await fetchDmGmAccess(serverUrl);
        const retried = await fetchDmGmAccess(serverUrl);

        expect(failed.error).toBeDefined();
        expect(retried.reconciled).toBe(true);
        expect(reconcileChannelAccess).toHaveBeenCalledTimes(2);
        expect(DmGmAccessStore.getAppliedReadScope(serverUrl)).toBe(DmGmScope.Allowed);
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

    it('should wait for a request that only stores the decisions, then ask again and apply the answer', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValue(allowed);

        const [, result] = await Promise.all([fetchDmGmDecisionsIfNeeded(serverUrl), fetchDmGmAccess(serverUrl)]);

        expect(result.reconciled).toBe(true);
        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(2);
        expect(reconcileChannelAccess).toHaveBeenCalledTimes(1);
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

    it('should not share a request whose answer a change made stale', async () => {
        let resolveFirst: (response: ActionSearchResponse) => void = () => undefined;
        mockClient.searchDmGmDecisions.mockImplementationOnce(() => new Promise((resolve) => {
            resolveFirst = resolve;
        })).mockResolvedValueOnce(allowed);

        const first = fetchDmGmDecisionsIfNeeded(serverUrl);
        DmGmAccessStore.expireServer(serverUrl);
        await fetchDmGmDecisionsIfNeeded(serverUrl);
        resolveFirst(denied);
        await first;

        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(2);
        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({decisions: allowed.decisions});
    });

    it('should make no request while the stored answer is current', async () => {
        const claim = DmGmAccessStore.startFetch(serverUrl)!;
        DmGmAccessStore.finishFetch(serverUrl, claim, {decisions: allowed.decisions});

        await fetchDmGmDecisionsIfNeeded(serverUrl);

        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });
});

describe('fetchDmGmDecisionsAfterSync', () => {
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
        await fetchDmGmDecisionsAfterSync(serverUrl);

        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });

    it('should make no request when a conversation is stored', async () => {
        await enableFeature();
        await seed([channel('channel1', {team_id: teamId, type: 'O'}), channel('gm1', {type: 'G', delete_at: 123})]);

        await fetchDmGmDecisionsAfterSync(serverUrl);

        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });

    it('should ask again and apply the answer while a current one denies reading everywhere', async () => {
        await enableFeature();
        await seed([channel('dm1', {})]);
        const claim = DmGmAccessStore.startFetch(serverUrl)!;
        DmGmAccessStore.finishFetch(serverUrl, claim, {decisions: denied.decisions});
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(allowed);

        await fetchDmGmDecisionsAfterSync(serverUrl);

        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(1);
        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({decisions: allowed.decisions});
        expect(reconcileChannelAccess).toHaveBeenCalledWith(serverUrl);
    });

    it('should store the answer without acting on it when no conversation is stored', async () => {
        await enableFeature();
        await seed([channel('channel1', {team_id: teamId, type: 'O'})]);
        mockClient.searchDmGmDecisions.mockResolvedValueOnce(denied);

        await fetchDmGmDecisionsAfterSync(serverUrl);

        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(1);
        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({decisions: denied.decisions});
        expect(removeDeniedChannels).not.toHaveBeenCalled();
    });
});

describe('fetchDmGmStartDecision and getDmGmStartDenial', () => {
    const currentUserId = 'me';
    const answer = (decisions: Record<string, RenderPermissionDecision>): ActionSearchResponse => ({
        resource: {type: 'permission', id: ''},
        results: [],
        decisions,
    });
    const allow = {allowed: true, evaluated: true};
    const deny = {allowed: false, evaluated: true};
    const perConversationStart = answer({
        [DmGmAction.ReadAccess]: allow,
        [DmGmAction.Start]: {allowed: true, evaluated: true, depends_on_other_users: true},
    });

    beforeAll(() => {
        (NetworkManager.getClient as jest.Mock) = jest.fn(() => mockClient);
    });

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
        await operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_USER_ID, value: currentUserId}],
            prepareRecordsOnly: false,
        });
    });

    afterEach(async () => {
        mockClient.searchDmGmDecisions.mockReset();
        DmGmAccessStore.removeServer(serverUrl);
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should allow without a request while channel access is not enforced', async () => {
        const result = await fetchDmGmStartDecision(serverUrl, ['user1']);

        expect(result).toEqual({decision: DmGmStartDecision.Allowed, readDeniedEverywhere: false});
        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();
    });

    it.each([
        ['allowed', allow, DmGmStartDecision.Allowed],
        ['denied', deny, DmGmStartDecision.Denied],
        ['not evaluated', {allowed: false, evaluated: false}, DmGmStartDecision.Unknown],
    ])('should answer from the session decision when it is %s, with one request', async (_, start, expected) => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValue(answer({[DmGmAction.ReadAccess]: allow, [DmGmAction.Start]: start}));

        const result = await fetchDmGmStartDecision(serverUrl, ['user1']);

        expect(result).toEqual({decision: expected, readDeniedEverywhere: false});
        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(1);
        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledWith();
    });

    it('should report reading denied everywhere', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValue(answer({[DmGmAction.ReadAccess]: deny, [DmGmAction.Start]: allow}));

        const result = await fetchDmGmStartDecision(serverUrl, ['user1']);

        expect(result).toEqual({decision: DmGmStartDecision.Allowed, readDeniedEverywhere: true});
    });

    it('should ask about the other people, the user aside, once while the answer is cached', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockImplementation(async (context?: ActionSearchContext) => (
            context ? answer({[DmGmAction.Start]: deny}) : perConversationStart
        ));

        const [first, second] = await Promise.all([
            fetchDmGmStartDecision(serverUrl, ['user2', currentUserId, 'user1', 'user2']),
            fetchDmGmStartDecision(serverUrl, ['user1', 'user2']),
        ]);
        const third = await fetchDmGmStartDecision(serverUrl, ['user2', 'user1']);

        expect(first.decision).toBe(DmGmStartDecision.DeniedForUsers);
        expect(second.decision).toBe(DmGmStartDecision.DeniedForUsers);
        expect(third.decision).toBe(DmGmStartDecision.DeniedForUsers);
        const contextCalls = mockClient.searchDmGmDecisions.mock.calls.filter(([context]) => context);
        expect(contextCalls).toHaveLength(1);
        expect(contextCalls[0][0]).toEqual({other_user_ids: ['user2', 'user1']});
    });

    it('should leave the start to the server when asking about the people fails', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockImplementation(async (context?: ActionSearchContext) => {
            if (context) {
                throw new Error('network');
            }
            return perConversationStart;
        });

        const result = await fetchDmGmStartDecision(serverUrl, ['user1']);

        expect(result.decision).toBe(DmGmStartDecision.Unknown);
        expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'user1')).toBeUndefined();
    });

    it('should refuse a new conversation with people a read rule denies, even when starting is allowed', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockImplementation(async (context?: ActionSearchContext) => (
            context ? answer({[DmGmAction.ReadAccess]: deny, [DmGmAction.Start]: allow}) : answer({
                [DmGmAction.ReadAccess]: {allowed: true, evaluated: true, depends_on_other_users: true},
                [DmGmAction.Start]: allow,
            })
        ));

        const result = await fetchDmGmStartDecision(serverUrl, ['user1']);

        expect(result).toEqual({decision: DmGmStartDecision.DeniedForUsers, readDeniedEverywhere: false});
        expect(mockClient.searchDmGmDecisions).toHaveBeenLastCalledWith({other_user_ids: ['user1']});
    });

    it('should not use an answer about the people when the decisions changed while it was in flight', async () => {
        await enableFeature();
        let resolveContext: (response: ActionSearchResponse) => void = () => undefined;
        mockClient.searchDmGmDecisions.mockImplementation((context?: ActionSearchContext) => {
            if (!context) {
                return Promise.resolve(perConversationStart);
            }
            return new Promise((resolve) => {
                resolveContext = resolve;
            });
        });

        const pending = fetchDmGmStartDecision(serverUrl, ['user1']);
        await new Promise(process.nextTick);
        await new Promise(process.nextTick);
        DmGmAccessStore.expireServer(serverUrl);
        resolveContext(answer({[DmGmAction.Start]: deny}));

        expect((await pending).decision).toBe(DmGmStartDecision.Unknown);
        expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'user1')).toBeUndefined();
    });

    it('should not ask about more people than a group message holds', async () => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValue(perConversationStart);

        const result = await fetchDmGmStartDecision(serverUrl, ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8']);

        expect(result.decision).toBe(DmGmStartDecision.Unknown);
        expect(mockClient.searchDmGmDecisions).toHaveBeenCalledTimes(1);
    });

    it('should open a stored DM or a stored group message with exactly these people without a request', async () => {
        await enableFeature();

        // The group message is found by its name alone: the other members' memberships may be missing.
        await seed([
            channel('dm1', {name: 'me__user1'}),
            channel('gm1', {type: 'G', name: await getGroupChannelName([currentUserId, 'user1', 'user2'])}),
        ]);

        expect(await getDmGmStartDenial(serverUrl, ['user1'])).toBeUndefined();
        expect(await getDmGmStartDenial(serverUrl, ['user2', 'user1'])).toBeUndefined();
        expect(mockClient.searchDmGmDecisions).not.toHaveBeenCalled();

        // Fewer people than the stored group message is another conversation.
        mockClient.searchDmGmDecisions.mockResolvedValue(answer({[DmGmAction.ReadAccess]: allow, [DmGmAction.Start]: deny}));
        await seed([channel('gm2', {type: 'G', name: await getGroupChannelName([currentUserId, 'user1', 'user3', 'user4'])})]);
        expect(await getDmGmStartDenial(serverUrl, ['user1', 'user3'])).toBe(StartDenial.Everywhere);
    });

    it.each([
        ['reading is denied everywhere', answer({[DmGmAction.ReadAccess]: deny, [DmGmAction.Start]: allow}), StartDenial.ReadEverywhere],
        ['starting is denied everywhere', answer({[DmGmAction.ReadAccess]: allow, [DmGmAction.Start]: deny}), StartDenial.Everywhere],
        ['both are allowed', answer({[DmGmAction.ReadAccess]: allow, [DmGmAction.Start]: allow}), undefined],
    ])('should refuse a new conversation when %s', async (_, response, expected) => {
        await enableFeature();
        mockClient.searchDmGmDecisions.mockResolvedValue(response);

        expect(await getDmGmStartDenial(serverUrl, ['user9'])).toBe(expected);
    });
});
