// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {chunk} from 'lodash';

import {addDirectChannelsToDefaultCategories, storeCategories} from '@actions/local/category';
import {removeCurrentUserFromChannel, storeAllMyChannels} from '@actions/local/channel';
import {CHANNEL_READ_ACCESS_VERSION} from '@constants/versions';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {queryAllMyChannel, queryMyChannelsByChannelIds, queryMyChannelsByTeam} from '@queries/servers/channel';
import {isChannelAccessEnforced} from '@queries/servers/render_permissions';
import {getConfigValue, getCurrentChannelId, getCurrentTeamId} from '@queries/servers/system';
import {getIsCRTEnabled} from '@queries/servers/thread';
import {getCurrentUser, getTeammateNameDisplay} from '@queries/servers/user';
import DmGmAccessStore from '@store/dm_gm_access_store';
import EphemeralStore, {type PendingChannelAccessChecks} from '@store/ephemeral_store';
import {isDMorGM} from '@utils/channel';
import {getFullErrorMessage} from '@utils/errors';
import {isMinimumServerVersion} from '@utils/helpers';
import {logDebug, logError} from '@utils/log';

import {fetchCategories} from './category';
import {fetchMissingDirectChannelsInfo, handleChannelAccessDenied} from './channel';
import {fetchRenderPermissions} from './render_permissions';
import {forceLogoutIfNecessary} from './session';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database, Model} from '@nozbe/watermelondb';

const BATCH_SIZE = 10;

// What a run of checks came to: whether any of them could not finish, a failed request or write, so
// a caller relying on the outcome knows to ask again.
type ChecksResult = {failed: boolean};

// Records prepared for one check, and whether part of it could not be prepared.
type PreparedChecks = {models: Model[]; failed: boolean};

// One run at a time per server: work arriving mid-run is picked up by its next pass, so a burst of
// events costs at most two passes and two passes never restore the same channel concurrently.
const running = new Map<string, Promise<ChecksResult>>();

// An archived channel is not brought back by the policy.
const isRestorable = (channel: Channel) => channel.delete_at === 0;

// Team passes in one run can prepare the same record: the default Direct Messages link of a restored
// conversation can also be listed by another team's fetched categories. A batch creating one record
// twice fails, so each is kept once, keyed by table and id because a channel and its my_channel record
// share an id.
const uniqueRecords = (models: Model[]) => {
    const seen = new Set<string>();
    return models.filter((model) => {
        const key = `${model.collection.table}:${model.id}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
};

// The request itself failed: the server refused it or could not be reached.
const logRequestFailure = (serverUrl: string, description: string, error: unknown) => {
    logDebug(`error on ${description}`, getFullErrorMessage(error));
    forceLogoutIfNecessary(serverUrl, error);
};

// A failed request drops its item and the rest carry on; a later run or sync picks it up.
async function fetchInBatches<T>(ids: string[], fetch: (id: string) => Promise<T>, description: string): Promise<T[]> {
    const results: T[] = [];
    for (const batch of chunk(ids, BATCH_SIZE)) {
        // eslint-disable-next-line no-await-in-loop
        const settled = await Promise.allSettled(batch.map(fetch));
        for (const result of settled) {
            if (result.status === 'fulfilled') {
                results.push(result.value);
            }
        }
    }

    if (results.length < ids.length) {
        logDebug(`reconcileChannelAccess: ${description} skipped`, ids.length - results.length);
    }
    return results;
}

// Direct and group messages belong to no team: they go back to every team's Direct Messages category
// without a request, and their display names and missing profiles are fetched in one batch. Teams whose
// categories were fetched are skipped: those categories list the conversations, and preparing the same
// link twice would fail the write.
async function prepareRestoredConversations(serverUrl: string, database: Database, operator: ServerDataOperator, conversations: Channel[], categorizedTeamIds: Set<string>): Promise<{models: Model[]; error?: unknown}> {
    const [user, teammateDisplayNameSetting] = await Promise.all([getCurrentUser(database), getTeammateNameDisplay(database)]);

    // Names the conversations in place, so they are stored named.
    const {users} = await fetchMissingDirectChannelsInfo(serverUrl, conversations, user?.locale, teammateDisplayNameSetting, user?.id, true);
    const {models: categoryModels, error} = await addDirectChannelsToDefaultCategories(serverUrl, conversations.map((c) => c.id), true, categorizedTeamIds);
    if (error) {
        return {models: [], error};
    }
    const userModels = users?.length ? await operator.handleUsers({users, prepareRecordsOnly: true}) : [];
    return {models: [...(categoryModels ?? []), ...userModels]};
}

// Puts restored channels back in their sidebar categories, fetched once per team. A team whose
// categories cannot be fetched keeps its channels out until a later run, and the others are still
// restored; the check reports the failure. Records that cannot all be prepared are dropped together,
// so no link is stored for a channel that is not.
async function prepareRestoredChannels(serverUrl: string, operator: ServerDataOperator, channels: Channel[], memberships: ChannelMembership[]): Promise<PreparedChecks> {
    const {database} = operator;
    const conversations = channels.filter(isDMorGM);
    const teamChannels = channels.filter((c) => !isDMorGM(c));

    const teamIds = [...new Set(teamChannels.map((c) => c.team_id))];
    const results = await fetchInBatches(teamIds, (teamId) => fetchCategories(serverUrl, teamId, false, true), 'team categories');
    const categories = results.flatMap((r) => r.categories ?? []);
    const categoriesFailed = results.length < teamIds.length || results.some((r) => r.error);

    const categorizedTeamIds = new Set(categories.map((c) => c.team_id));
    const restored = [...teamChannels.filter((c) => categorizedTeamIds.has(c.team_id)), ...conversations];
    if (!restored.length) {
        return {models: [], failed: categoriesFailed};
    }

    const models: Model[] = [];
    if (conversations.length) {
        const prepared = await prepareRestoredConversations(serverUrl, database, operator, conversations, categorizedTeamIds);
        if (prepared.error) {
            return {models: [], failed: true};
        }
        models.push(...prepared.models);
    }

    const isCRTEnabled = await getIsCRTEnabled(database);
    const {models: channelModels, error: channelError} = await storeAllMyChannels(serverUrl, restored, memberships, isCRTEnabled, true);
    if (channelError) {
        return {models: [], failed: true};
    }
    models.push(...(channelModels ?? []));

    if (categories.length) {
        const {models: categoryModels, error: categoryError} = await storeCategories(serverUrl, categories, true, true);
        if (categoryError) {
            return {models: [], failed: true};
        }
        models.push(...(categoryModels ?? []));
    }
    return {models, failed: categoriesFailed};
}

/**
 * Removes channels the user can no longer read. The open one is kicked last: on tablet the kick switches
 * to a fallback channel, which must not be one about to be removed.
 */
export async function removeDeniedChannels(serverUrl: string, operator: ServerDataOperator, deniedIds: string[]) {
    const currentChannelId = await getCurrentChannelId(operator.database);
    const removed: Model[] = [];
    for (const id of deniedIds) {
        if (id !== currentChannelId) {
            // eslint-disable-next-line no-await-in-loop
            const {models: prepared} = await removeCurrentUserFromChannel(serverUrl, id, true);
            if (prepared?.length) {
                removed.push(...prepared);
            }
        }
    }

    if (removed.length) {
        await operator.batchRecords(removed, 'removeDeniedChannels');
    }

    if (deniedIds.includes(currentChannelId)) {
        // Shared with a denied view call or render decision, so the open channel is kicked once.
        await handleChannelAccessDenied(serverUrl, currentChannelId);
    }
}

// The server leaves denied and archived channels out of the team's channel list, so the list alone
// tells which stored channels were denied and which were regained. It lists the direct and group
// messages too, each left out when a read policy denies it. Memberships are only fetched to restore the
// regained ones. Every team lists the same direct and group messages, so one already restored by an
// earlier team's pass of the run (restoredConversationIds, added to here) is not prepared again.
async function checkTeam(serverUrl: string, operator: ServerDataOperator, teamId: string, restoredConversationIds: Set<string>): Promise<PreparedChecks> {
    const {database} = operator;
    const client = NetworkManager.getClient(serverUrl);

    // Read before the request: a channel joined or left while it is in flight would otherwise be
    // compared against a list that predates it, and wrongly purged or restored.
    const [teamChannelIds, conversationIds, allChannelIds] = await Promise.all([
        queryMyChannelsByTeam(database, teamId).fetchIds(),
        queryMyChannelsByTeam(database, '').fetchIds(),
        queryAllMyChannel(database).fetchIds(),
    ]);

    let channels: Channel[];
    try {
        channels = await client.getMyChannels(teamId);
    } catch (error) {
        logRequestFailure(serverUrl, 'checkTeam', error);
        return {models: [], failed: true};
    }

    // An empty list means every stored channel was denied: a user with no memberships at all gets a
    // 404 instead.
    const listed = new Set(channels.map((c) => c.id));
    const deniedIds = [...teamChannelIds, ...conversationIds].filter((id) => !listed.has(id));
    if (deniedIds.length) {
        await removeDeniedChannels(serverUrl, operator, deniedIds);
    }

    const storedIds = new Set(allChannelIds);
    const regained = channels.filter((c) => !storedIds.has(c.id) && !restoredConversationIds.has(c.id) && isRestorable(c));
    if (!regained.length) {
        return {models: [], failed: false};
    }

    let memberships: ChannelMembership[];
    try {
        memberships = await client.getMyChannelMembers(teamId);
    } catch (error) {
        logRequestFailure(serverUrl, 'checkTeam memberships', error);
        return {models: [], failed: true};
    }

    const prepared = await prepareRestoredChannels(serverUrl, operator, regained, memberships);

    // Prepared records include the conversations whenever there are any: their preparation fails as a whole.
    if (prepared.models.length) {
        for (const c of regained.filter(isDMorGM)) {
            restoredConversationIds.add(c.id);
        }
    }
    return prepared;
}

async function checkChannels(serverUrl: string, operator: ServerDataOperator, channelIds: string[]): Promise<PreparedChecks> {
    const client = NetworkManager.getClient(serverUrl);
    const storedIds = new Set(await queryMyChannelsByChannelIds(operator.database, channelIds).fetchIds());

    // A stored channel is re-checked through its render decision, which drops it when denied.
    await fetchInBatches(channelIds.filter((id) => storedIds.has(id)), (id) => fetchRenderPermissions(serverUrl, id), 'channel decisions');

    // Any other channel may have just been regained; one still denied answers 403, which is not a failure.
    const fetched = await fetchInBatches(
        channelIds.filter((id) => !storedIds.has(id)),
        (id) => Promise.all([client.getChannel(id), client.getMyChannelMember(id)]),
        'regained channels',
    );
    const regained = fetched.map(([channel]) => channel).filter(isRestorable);
    if (!regained.length) {
        return {models: [], failed: false};
    }
    return prepareRestoredChannels(serverUrl, operator, regained, fetched.map(([, membership]) => membership));
}

async function runChecks(serverUrl: string, {teamIds, channelIds}: PendingChannelAccessChecks): Promise<ChecksResult> {
    let restored = false;
    let failed = false;
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        if (!(await isChannelAccessEnforced(database))) {
            return {failed: false};
        }

        // Older servers still list denied channels; the view call and the render decision are what
        // catch a denial there.
        if (teamIds.size && isMinimumServerVersion(await getConfigValue(database, 'Version'), ...CHANNEL_READ_ACCESS_VERSION)) {
            const models: Model[] = [];
            const restoredConversationIds = new Set<string>();
            for (const teamId of teamIds) {
                // eslint-disable-next-line no-await-in-loop
                const result = await checkTeam(serverUrl, operator, teamId, restoredConversationIds);
                models.push(...result.models);
                failed = failed || result.failed;
            }
            if (models.length) {
                await operator.batchRecords(uniqueRecords(models), 'checkTeamChannelAccess', true);
                restored = true;
            }
        }

        // Written separately from the team pass so a channel both regained there and named by an
        // event is created once.
        if (channelIds.size) {
            const {models, failed: channelsFailed} = await checkChannels(serverUrl, operator, [...channelIds]);
            failed = failed || channelsFailed;
            if (models.length) {
                await operator.batchRecords(models, 'checkChannelAccess', true);
                restored = true;
            }
        }
    } catch (error) {
        // A failed write, a database read, a missing client or a bug; a failed request is handled where
        // it is made.
        logError('error on reconcileChannelAccess', getFullErrorMessage(error));
        failed = true;
    }

    // A start check settled before a conversation came back would otherwise keep refusing it.
    if (restored) {
        DmGmAccessStore.notifyConversationsRestored(serverUrl);
    }
    return {failed};
}

// Joins the run in progress, whose loop takes this work in a later pass, or starts one. The result is
// the whole run's, so a failed pass of someone else's work also reads as failed: asking again is safe.
function drain(serverUrl: string): Promise<ChecksResult> {
    const inProgress = running.get(serverUrl);
    if (inProgress) {
        return inProgress;
    }

    // Started after it is registered, so the cleanup in finally always finds it.
    const run = Promise.resolve().then(async () => {
        let failed = false;
        try {
            for (let work = EphemeralStore.takePendingChannelAccessChecks(serverUrl); work; work = EphemeralStore.takePendingChannelAccessChecks(serverUrl)) {
                // eslint-disable-next-line no-await-in-loop
                const result = await runChecks(serverUrl, work);
                failed = failed || result.failed;
            }
        } finally {
            running.delete(serverUrl);
        }
        return {failed};
    });
    running.set(serverUrl, run);
    return run;
}

function schedule(serverUrl: string, check: {teamId?: string; channelId?: string}) {
    EphemeralStore.addPendingChannelAccessCheck(serverUrl, check);
    return drain(serverUrl);
}

// Only the current team, so a policy edit costs each client one request: other teams' denied channels
// are dropped by the next sync, or when opened (the view call is refused). An error when a check could
// not finish, so the caller knows the stored channels may not match the policy yet.
export async function reconcileChannelAccess(serverUrl: string): Promise<{error?: unknown}> {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const teamId = await getCurrentTeamId(database);
        if (teamId) {
            const {failed} = await schedule(serverUrl, {teamId});
            if (failed) {
                return {error: new Error('channel access checks did not finish')};
            }
        }
        return {};
    } catch (error) {
        logError('error on reconcileChannelAccess', getFullErrorMessage(error));
        return {error};
    }
}

export function checkChannelAccess(serverUrl: string, channelId: string) {
    return schedule(serverUrl, {channelId});
}
