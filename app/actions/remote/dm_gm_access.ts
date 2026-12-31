// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DmGmAction} from '@constants/access_control';
import {DM_GM_ACCESS_VERSION} from '@constants/versions';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {hasStoredConversationWith, queryMyChannelsByTeam} from '@queries/servers/channel';
import {isChannelAccessEnforced} from '@queries/servers/render_permissions';
import {getConfigValue, getCurrentUserId} from '@queries/servers/system';
import DmGmAccessStore, {DmGmScope, getDmGmReadScope, getDmGmScope, getRecipientKey, type FetchClaim} from '@store/dm_gm_access_store';
import {DmGmStartDecision, toStartDenial, type StartDenial} from '@utils/dm_gm_start';
import {getFullErrorMessage} from '@utils/errors';
import {isMinimumServerVersion} from '@utils/helpers';
import {logDebug, logError} from '@utils/log';

import {reconcileChannelAccess, removeDeniedChannels} from './channel_access';
import {forceLogoutIfNecessary} from './session';

// The request fetchDmGmDecisionsIfNeeded has in flight per server, with the claim it was sent under, so a
// caller can wait for its answer while the claim holds.
const sessionRequests: {[serverUrl: string]: {claim: FetchClaim; request: Promise<void>}} = {};

// The request fetchDmGmDecisionsIfNeeded has in flight, unless a change revoked its claim.
const getSessionRequest = (serverUrl: string) => {
    const pending = sessionRequests[serverUrl];
    return pending && DmGmAccessStore.holdsClaim(serverUrl, pending.claim) ? pending.request : undefined;
};

type DmGmAccessResult = {decisions?: Record<string, RenderPermissionDecision>; reconciled?: boolean; error?: unknown};

// The run of fetchDmGmAccess in progress per server, which the next one waits for.
const accessRuns: {[serverUrl: string]: Promise<DmGmAccessResult>} = {};

/**
 * Fetches the session's direct and group message decisions and applies the read one to the stored
 * conversations. One answer covers every conversation unless it depends on the people in each:
 * - denied everywhere: every stored conversation is removed, without a list request;
 * - per conversation, or allowed after being anything else: the team's channel list, which leaves out
 *   each conversation the user can't read, is compared against the stored ones;
 * - allowed, as it was last applied: nothing to do.
 *
 * One run at a time per server, each after the one before has applied its answer, so an older answer
 * never lands after a newer one. A request that only stores the decisions is waited for, then asked
 * again, as it applies nothing. Skipped while the server does not enforce channel access or predates
 * the actions.
 * @returns the decisions, and whether the channel list was reconciled
 */
export function fetchDmGmAccess(serverUrl: string): Promise<DmGmAccessResult> {
    const run = (accessRuns[serverUrl] ?? Promise.resolve()).then(() => applyDmGmAccess(serverUrl));
    accessRuns[serverUrl] = run;
    const release = () => {
        if (accessRuns[serverUrl] === run) {
            delete accessRuns[serverUrl];
        }
    };
    run.then(release, release);
    return run;
}

async function applyDmGmAccess(serverUrl: string): Promise<DmGmAccessResult> {
    let claim = DmGmAccessStore.startFetch(serverUrl);
    const pending = claim ? undefined : getSessionRequest(serverUrl);
    if (pending) {
        await pending;
        claim = DmGmAccessStore.startFetch(serverUrl);
    }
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

        const previousScope = DmGmAccessStore.getAppliedReadScope(serverUrl);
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
            DmGmAccessStore.setAppliedReadScope(serverUrl, scope);
            return {decisions};
        }

        if (scope && !(scope === DmGmScope.Allowed && previousScope === DmGmScope.Allowed)) {
            // Applied only once the stored conversations match it, so the next answer tries again.
            const {error} = await reconcileChannelAccess(serverUrl);
            if (error) {
                return {decisions, error};
            }
            DmGmAccessStore.setAppliedReadScope(serverUrl, scope);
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

/**
 * Fetches and stores the session's direct and group message decisions when none is current, without
 * acting on them: for copy that depends on whether a denial covers every conversation, and for the start
 * check. Shares a request in flight while its claim holds, so an answer a change made stale is not
 * waited for; while fetchDmGmAccess holds the slot, returns without waiting.
 */
export function fetchDmGmDecisionsIfNeeded(serverUrl: string): Promise<void> {
    const entry = DmGmAccessStore.getEntry(serverUrl);
    if (entry && !entry.expired) {
        return Promise.resolve();
    }
    const pending = getSessionRequest(serverUrl);
    if (pending) {
        return pending;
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
            if (sessionRequests[serverUrl]?.claim === claim) {
                delete sessionRequests[serverUrl];
            }
        }
    })();
    sessionRequests[serverUrl] = {claim, request};
    return request;
}

/**
 * Brings the session's direct and group message decisions up to date after the entry sync.
 * - Reading denied everywhere, by the last answer applied or stored: asked again and applied, as a
 *   policy change may have been missed while disconnected, and a cached denial would keep the
 *   conversations away until it expires.
 * - Otherwise, with no conversation stored: stored without acting on them, which tells an empty list
 *   apart from one a policy hides.
 * - Otherwise: nothing, as sync removes the conversations the user can't read.
 * Skipped while the server does not enforce channel access or predates the actions.
 */
export async function fetchDmGmDecisionsAfterSync(serverUrl: string) {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const [enforced, version] = await Promise.all([isChannelAccessEnforced(database), getConfigValue(database, 'Version')]);
        if (!enforced || !isMinimumServerVersion(version, ...DM_GM_ACCESS_VERSION)) {
            return;
        }

        const deniedEverywhere = DmGmAccessStore.getAppliedReadScope(serverUrl) === DmGmScope.Denied ||
            getDmGmReadScope(DmGmAccessStore.getEntry(serverUrl)) === DmGmScope.Denied;
        if (deniedEverywhere) {
            await fetchDmGmAccess(serverUrl);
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
 * The decisions with these people, asked once per set of people while they are cached. Undefined when
 * the request failed, or when the decisions may have changed while it was in flight.
 */
function fetchRecipientDecisions(serverUrl: string, otherUserIds: string[]): Promise<Record<string, RenderPermissionDecision> | undefined> {
    const key = getRecipientKey(otherUserIds);
    const cached = DmGmAccessStore.getRecipientDecisions(serverUrl, key);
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
            if (!DmGmAccessStore.setRecipientDecisions(serverUrl, key, decisions, generation)) {
                logDebug('fetchRecipientDecisions: decisions changed while in flight');
                return undefined;
            }
            return decisions;
        } catch (error) {
            logDebug('error on fetchRecipientDecisions', getFullErrorMessage(error));
            forceLogoutIfNecessary(serverUrl, error);
            return undefined;
        }
    })();
    DmGmAccessStore.trackRecipientRequest(serverUrl, key, request);
    return request;
}

/**
 * Whether the user may start a direct or group message with these people, and whether reading them is
 * denied in every conversation. Starting needs reading too: a conversation the user can't read would only
 * vanish. The session's decisions settle it unless one depends on the people, who are then asked about
 * (the current user aside, at most as many as a group message holds). Unknown when the server could not
 * say, so the start is left to the server. No request while the server does not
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

        const startScope = getDmGmScope(entry, DmGmAction.Start);
        switch (startScope) {
            case DmGmScope.Denied:
                return {decision: DmGmStartDecision.Denied, readDeniedEverywhere};
            case DmGmScope.Allowed:
            case DmGmScope.PerConversation:
                break;
            default:
                return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }

        const askStart = startScope === DmGmScope.PerConversation;
        const askRead = getDmGmReadScope(entry) === DmGmScope.PerConversation;
        if (!askStart && !askRead) {
            return {decision: DmGmStartDecision.Allowed, readDeniedEverywhere};
        }

        const others = Array.from(new Set(otherUserIds.filter((id) => id !== currentUserId)));
        if (!others.length || others.length > MAX_CONTEXT_USERS) {
            logDebug('fetchDmGmStartDecision: no people to ask about', others.length);
            return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }

        const decisions = await fetchRecipientDecisions(serverUrl, others);
        if (!decisions) {
            return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }

        // A deny carrying a reason is a fail-closed evaluation error, not a denial.
        const read = decisions[DmGmAction.ReadAccess];
        if (askRead && read?.evaluated && !read.reason && !read.allowed) {
            return {decision: DmGmStartDecision.DeniedForUsers, readDeniedEverywhere};
        }
        if (!askStart) {
            return {decision: DmGmStartDecision.Allowed, readDeniedEverywhere};
        }

        const start = decisions[DmGmAction.Start];
        if (!start?.evaluated || start.reason) {
            return {decision: DmGmStartDecision.Unknown, readDeniedEverywhere};
        }
        return {decision: start.allowed ? DmGmStartDecision.Allowed : DmGmStartDecision.DeniedForUsers, readDeniedEverywhere};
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
