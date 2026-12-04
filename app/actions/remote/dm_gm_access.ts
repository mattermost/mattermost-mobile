// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DmGmAction} from '@constants/access_control';
import {DM_GM_ACCESS_VERSION} from '@constants/versions';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {hasStoredConversationWith, queryMyChannelsByTeam} from '@queries/servers/channel';
import {isChannelAccessEnforced} from '@queries/servers/render_permissions';
import {getConfigValue, getCurrentUserId} from '@queries/servers/system';
import DmGmAccessStore, {DmGmScope, getDmGmReadScope, getDmGmScope, getRecipientKey} from '@store/dm_gm_access_store';
import {DmGmStartDecision, toStartDenial, type StartDenial} from '@utils/dm_gm_start';
import {getFullErrorMessage} from '@utils/errors';
import {isMinimumServerVersion} from '@utils/helpers';
import {logDebug, logError} from '@utils/log';

import {reconcileChannelAccess, removeDeniedChannels} from './channel_access';
import {forceLogoutIfNecessary} from './session';

/**
 * Fetches the session's direct and group message decisions and applies the read one to the stored
 * conversations. One answer covers every conversation unless it depends on the people in each:
 * - denied everywhere: every stored conversation is removed, without a list request;
 * - per conversation, or allowed after being anything else: the team's channel list, which leaves out
 *   each conversation the user can't read, is compared against the stored ones;
 * - allowed, as it already was: nothing to do.
 *
 * Deduplicated while in flight. Skipped while the server does not enforce channel access or predates
 * the actions.
 * @returns the decisions, and whether the channel list was reconciled
 */
export async function fetchDmGmAccess(serverUrl: string): Promise<{decisions?: Record<string, RenderPermissionDecision>; reconciled?: boolean; error?: unknown}> {
    const claim = DmGmAccessStore.startFetch(serverUrl);
    if (!claim) {
        return {};
    }

    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const [enforced, version] = await Promise.all([isChannelAccessEnforced(database), getConfigValue(database, 'Version')]);
        if (!enforced || !isMinimumServerVersion(version, ...DM_GM_ACCESS_VERSION)) {
            DmGmAccessStore.finishFetch(serverUrl, claim);
            return {};
        }

        const previousScope = getDmGmReadScope(DmGmAccessStore.getEntry(serverUrl));
        let response: ActionSearchResponse;
        try {
            response = await NetworkManager.getClient(serverUrl).searchDmGmDecisions();
        } catch (error) {
            // A failed request says nothing new about the policy: the previous answer is kept.
            logDebug('error on fetchDmGmAccess', getFullErrorMessage(error));
            forceLogoutIfNecessary(serverUrl, error);
            DmGmAccessStore.finishFetch(serverUrl, claim);
            return {error};
        }

        const {decisions = {}} = response;

        // An answer evaluated before a later change is not acted on: that change refetches.
        if (!DmGmAccessStore.finishFetch(serverUrl, claim, {decisions})) {
            return {decisions};
        }

        const scope = getDmGmReadScope({decisions});
        if (scope === DmGmScope.Denied) {
            const conversationIds = await queryMyChannelsByTeam(database, '', true).fetchIds();
            if (conversationIds.length) {
                await removeDeniedChannels(serverUrl, operator, conversationIds);
            }
            return {decisions};
        }

        if (scope && !(scope === DmGmScope.Allowed && previousScope === DmGmScope.Allowed)) {
            await reconcileChannelAccess(serverUrl);
            return {decisions, reconciled: true};
        }

        logDebug('fetchDmGmAccess: no conversation to reconcile', String(scope));
        return {decisions};
    } catch (error) {
        logError('error on fetchDmGmAccess', getFullErrorMessage(error));
        DmGmAccessStore.finishFetch(serverUrl, claim);
        return {error};
    }
}

// The most other people a decision request may name, as many as a group message holds besides the user.
const MAX_CONTEXT_USERS = 7;

// The request fetchDmGmDecisionsIfNeeded has in flight per server, so a caller can wait for its answer.
const sessionRequests: {[serverUrl: string]: Promise<void>} = {};

/**
 * Fetches and stores the session's direct and group message decisions when none is current, without
 * acting on them: for copy that depends on whether a denial covers every conversation, and for the start
 * check. Shares a request in flight; while fetchDmGmAccess holds the slot, returns without waiting.
 */
export function fetchDmGmDecisionsIfNeeded(serverUrl: string): Promise<void> {
    const entry = DmGmAccessStore.getEntry(serverUrl);
    if (entry && !entry.expired) {
        return Promise.resolve();
    }
    if (serverUrl in sessionRequests) {
        return sessionRequests[serverUrl];
    }
    const claim = DmGmAccessStore.startFetch(serverUrl);
    if (!claim) {
        return Promise.resolve();
    }

    const request = (async () => {
        try {
            const {decisions = {}} = await NetworkManager.getClient(serverUrl).searchDmGmDecisions();
            DmGmAccessStore.finishFetch(serverUrl, claim, {decisions});
        } catch (error) {
            logDebug('error on fetchDmGmDecisionsIfNeeded', getFullErrorMessage(error));
            forceLogoutIfNecessary(serverUrl, error);
            DmGmAccessStore.finishFetch(serverUrl, claim);
        } finally {
            delete sessionRequests[serverUrl];
        }
    })();
    sessionRequests[serverUrl] = request;
    return request;
}

/**
 * Fetches the session's direct and group message decisions after the entry sync when no conversation is
 * stored, without acting on them. Sync removes the conversations the user can't read, so a stored one
 * means reading isn't denied everywhere; with none, the decisions tell an empty list apart from one a
 * policy hides. Skipped while the server does not enforce channel access or predates the actions.
 */
export async function fetchDmGmDecisionsAfterSync(serverUrl: string) {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const [enforced, version] = await Promise.all([isChannelAccessEnforced(database), getConfigValue(database, 'Version')]);
        if (!enforced || !isMinimumServerVersion(version, ...DM_GM_ACCESS_VERSION)) {
            return;
        }
        const storedCount = await queryMyChannelsByTeam(database, '', true).fetchCount();
        if (storedCount) {
            logDebug('fetchDmGmDecisionsAfterSync: conversations stored', storedCount);
            return;
        }
        await fetchDmGmDecisionsIfNeeded(serverUrl);
    } catch (error) {
        logError('error on fetchDmGmDecisionsAfterSync', getFullErrorMessage(error));
    }
}

/**
 * The start decision with these people, asked once per set of people while it is cached. Undefined when
 * the request failed.
 */
function fetchRecipientStartDecision(serverUrl: string, otherUserIds: string[]): Promise<RenderPermissionDecision | undefined> {
    const key = getRecipientKey(otherUserIds);
    const cached = DmGmAccessStore.getRecipientDecision(serverUrl, key);
    if (cached) {
        return Promise.resolve(cached);
    }
    const pending = DmGmAccessStore.getRecipientRequest(serverUrl, key);
    if (pending) {
        return pending;
    }

    const generation = DmGmAccessStore.getGeneration(serverUrl);
    const request = (async () => {
        try {
            const {decisions = {}} = await NetworkManager.getClient(serverUrl).searchDmGmDecisions({other_user_ids: otherUserIds});
            const decision = decisions[DmGmAction.Start];
            if (decision) {
                DmGmAccessStore.setRecipientDecision(serverUrl, key, decision, generation);
            }
            return decision;
        } catch (error) {
            logDebug('error on fetchRecipientStartDecision', getFullErrorMessage(error));
            forceLogoutIfNecessary(serverUrl, error);
            return undefined;
        }
    })();
    DmGmAccessStore.trackRecipientRequest(serverUrl, key, request);
    return request;
}

/**
 * Whether the user may start a direct or group message with these people, and whether reading them is
 * denied in every conversation. The session's decision settles it unless it depends on the people, who
 * are then asked about (the current user aside, at most as many as a group message holds). Unknown when
 * the server could not say, so the start is left to the server. No request while the server does not
 * enforce channel access or predates the actions.
 */
export async function fetchDmGmStartDecision(serverUrl: string, otherUserIds: string[]): Promise<{decision: DmGmStartDecision; readDeniedEverywhere: boolean}> {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const [enforced, version, currentUserId] = await Promise.all([
            isChannelAccessEnforced(database),
            getConfigValue(database, 'Version'),
            getCurrentUserId(database),
        ]);
        if (!enforced || !isMinimumServerVersion(version, ...DM_GM_ACCESS_VERSION)) {
            return {decision: DmGmStartDecision.Allowed, readDeniedEverywhere: false};
        }

        await fetchDmGmDecisionsIfNeeded(serverUrl);
        const entry = DmGmAccessStore.getEntry(serverUrl);
        const readDeniedEverywhere = getDmGmReadScope(entry) === DmGmScope.Denied;

        switch (getDmGmScope(entry, DmGmAction.Start)) {
            case DmGmScope.Allowed:
                return {decision: DmGmStartDecision.Allowed, readDeniedEverywhere};
            case DmGmScope.Denied:
                return {decision: DmGmStartDecision.Denied, readDeniedEverywhere};
            case DmGmScope.PerConversation:
                break;
            default:
                return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }

        const others = Array.from(new Set(otherUserIds.filter((id) => id !== currentUserId)));
        if (!others.length || others.length > MAX_CONTEXT_USERS) {
            logDebug('fetchDmGmStartDecision: no people to ask about', others.length);
            return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }

        const decision = await fetchRecipientStartDecision(serverUrl, others);
        if (!decision?.evaluated || decision.reason) {
            return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }
        return {decision: decision.allowed ? DmGmStartDecision.Allowed : DmGmStartDecision.DeniedForUsers, readDeniedEverywhere};
    } catch (error) {
        logError('error on fetchDmGmStartDecision', getFullErrorMessage(error));
        return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere: false};
    }
}

/**
 * Why the user can't open a direct or group message with these people, if they can't. One already stored
 * always opens, with no request; a new one needs both Start and Read.
 */
export async function getDmGmStartDenial(serverUrl: string, otherUserIds: string[]): Promise<StartDenial | undefined> {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const currentUserId = await getCurrentUserId(database);
        if (await hasStoredConversationWith(database, currentUserId, otherUserIds)) {
            return undefined;
        }
        const {decision, readDeniedEverywhere} = await fetchDmGmStartDecision(serverUrl, otherUserIds);
        return toStartDenial(decision, readDeniedEverywhere);
    } catch (error) {
        logError('error on getDmGmStartDenial', getFullErrorMessage(error));
        return undefined;
    }
}
