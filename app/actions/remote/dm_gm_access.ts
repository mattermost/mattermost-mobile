// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DM_GM_ACCESS_VERSION} from '@constants/versions';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {queryMyChannelsByTeam} from '@queries/servers/channel';
import {isChannelAccessEnforced} from '@queries/servers/render_permissions';
import {getConfigValue} from '@queries/servers/system';
import DmGmAccessStore, {DmGmScope, getDmGmReadScope} from '@store/dm_gm_access_store';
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

/**
 * Fetches and stores the session's direct and group message decisions when none is current, without
 * acting on them: for copy that depends on whether a denial covers every conversation. Shares a request
 * in flight.
 */
export async function fetchDmGmDecisionsIfNeeded(serverUrl: string) {
    const entry = DmGmAccessStore.getEntry(serverUrl);
    if (entry && !entry.expired) {
        return;
    }
    const claim = DmGmAccessStore.startFetch(serverUrl);
    if (!claim) {
        return;
    }

    try {
        const {decisions = {}} = await NetworkManager.getClient(serverUrl).searchDmGmDecisions();
        DmGmAccessStore.finishFetch(serverUrl, claim, {decisions});
    } catch (error) {
        logDebug('error on fetchDmGmDecisionsIfNeeded', getFullErrorMessage(error));
        forceLogoutIfNecessary(serverUrl, error);
        DmGmAccessStore.finishFetch(serverUrl, claim);
    }
}
