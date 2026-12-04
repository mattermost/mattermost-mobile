// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {combineLatest, of as of$, type Observable} from 'rxjs';
import {distinctUntilChanged, map, shareReplay, switchMap} from 'rxjs/operators';

import {observeRedactionEnforced, observeRequiredRedactionEpoch} from '@actions/local/redaction';
import {License} from '@constants';
import {RENDER_PERMISSIONS_VERSION} from '@constants/versions';
import DatabaseManager from '@database/manager';
import DmGmAccessStore, {DmGmReadScope, getDmGmReadScope} from '@store/dm_gm_access_store';
import RenderPermissionsStore from '@store/render_permissions_store';
import {isMinimumLicenseTier, isMinimumServerVersion} from '@utils/helpers';
import {resolveRenderPermission, shouldFetchRenderPermissions} from '@utils/render_permissions';

import {getConfigValue, getLicense, isRedactionEnforced, observeConfigBooleanValue, observeConfigValue, observeLicense} from './system';

import type {RenderPermissionActionName} from '@constants/access_control';
import type {Database} from '@nozbe/watermelondb';

/**
 * Whether render-time decisions apply: ABAC is enforced and the server has the decisions API. Below
 * that version no decision can ever be fetched, so actions render as they would without ABAC.
 */
const observeRenderPermissionsEnforced = (database: Database): Observable<boolean> => {
    return combineLatest([
        observeRedactionEnforced(database),
        observeConfigValue(database, 'Version'),
    ]).pipe(
        map(([enforced, version]) => enforced && isMinimumServerVersion(version, ...RENDER_PERMISSIONS_VERSION)),
        distinctUntilChanged(),
    );
};

/**
 * Whether the current user may perform an action in a channel, as decided by ABAC permission
 * policies. Emits `allowWhenUnenforced` while ABAC is not enforced, the server predates the decisions
 * API or it answered without the action, and `allowWhenNotEvaluated` until an answer is stored; it
 * never fetches one itself (see useFetchRenderPermissions).
 */
export const observeRenderPermission = (
    database: Database,
    serverUrl: string,
    channelId: string | undefined,
    action: RenderPermissionActionName,
    allowWhenUnenforced: boolean,
    allowWhenNotEvaluated = allowWhenUnenforced,
): Observable<boolean> => {
    return combineLatest([
        observeRenderPermissionsEnforced(database),
        channelId ? RenderPermissionsStore.observeEntry(serverUrl, channelId) : of$(undefined),
    ]).pipe(
        map(([enforced, entry]) => resolveRenderPermission(enforced, entry, action, allowWhenUnenforced, allowWhenNotEvaluated)),
        distinctUntilChanged(),
    );
};

// The server only enforces channel access actions behind the ChannelPermissionActions feature flag, on
// Enterprise Advanced.
const isChannelAccessActive = (enforced: boolean, license: ClientLicense | undefined, flag: boolean) => {
    return enforced && flag && isMinimumLicenseTier(license, License.SKU_SHORT_NAME.EnterpriseAdvanced);
};

/**
 * Mirrors channelReadAccessEnforcementActive (server app/channel_read_access.go): ABAC enforced, the
 * ChannelPermissionActions flag on, and an Enterprise Advanced license.
 */
export const isChannelAccessEnforced = async (database: Database) => {
    const [enforced, license, flag] = await Promise.all([
        isRedactionEnforced(database),
        getLicense(database),
        getConfigValue(database, 'FeatureFlagChannelPermissionActions'),
    ]);
    return isChannelAccessActive(enforced, license, flag === 'true');
};

// Shared per database like observeRedactionEnforced: the write check of every post row reads it.
const channelAccessEnforcedStreams = new WeakMap<Database, Observable<boolean>>();

const observeChannelAccessEnforced = (database: Database): Observable<boolean> => {
    const existing = channelAccessEnforcedStreams.get(database);
    if (existing) {
        return existing;
    }

    const stream = combineLatest([
        observeRedactionEnforced(database),
        observeLicense(database),
        observeConfigBooleanValue(database, 'FeatureFlagChannelPermissionActions'),
    ]).pipe(
        map(([enforced, license, flag]) => isChannelAccessActive(enforced, license, flag)),
        distinctUntilChanged(),
        shareReplay({bufferSize: 1, refCount: true}),
    );
    channelAccessEnforcedStreams.set(database, stream);
    return stream;
};

/**
 * Whether an ABAC policy denies the current user a channel access action (write, management). Only
 * while the server enforces channel access (ABAC on, the ChannelPermissionActions flag on, Enterprise
 * Advanced): otherwise the decisions API can still deny, from policies kept while the flag is off or by
 * failing closed below Enterprise Advanced, and those denies would lock controls the server allows. When
 * enforced, a fail-closed deny (one with a reason) counts, as enforcement fails closed too. Emits false
 * until a decision is stored; it never fetches one itself (see useFetchRenderPermissions).
 */
export const observeChannelActionDenied = (
    database: Database,
    serverUrl: string,
    channelId: string,
    action: RenderPermissionActionName,
): Observable<boolean> => {
    return observeChannelAccessEnforced(database).pipe(
        switchMap((enforced) => (enforced ? RenderPermissionsStore.observeEntry(serverUrl, channelId) : of$(undefined))),
        map((entry) => {
            const decision = entry?.decisions[action];
            return Boolean(decision?.evaluated && !decision.allowed);
        }),
        distinctUntilChanged(),
    );
};

/**
 * Emits whether the channel's decisions have to be fetched, on every change of what that depends on.
 * Deliberately not deduplicated: an answer stored stale (an invalidation landed while it was in
 * flight) keeps this true, and swallowing that second true would leave the decision unrevalidated.
 */
export const observeShouldFetchRenderPermissions = (database: Database, serverUrl: string, channelId: string): Observable<boolean> => {
    return combineLatest([
        observeRenderPermissionsEnforced(database),
        observeRequiredRedactionEpoch(database, channelId),
        RenderPermissionsStore.observeEntry(serverUrl, channelId),
    ]).pipe(
        map(([enforced, requiredEpoch, entry]) => shouldFetchRenderPermissions(enforced, requiredEpoch, entry)),
    );
};

/**
 * Whether reading direct and group messages is denied in every conversation, as last answered for the
 * session, while the server enforces channel access. Never fetches the answer itself.
 */
export const observeDmGmReadDeniedEverywhere = (database: Database): Observable<boolean> => {
    const serverUrl = DatabaseManager.getServerUrlForDatabase(database);
    if (!serverUrl) {
        return of$(false);
    }

    return observeChannelAccessEnforced(database).pipe(
        switchMap((enforced) => (enforced ? DmGmAccessStore.observeEntry(serverUrl) : of$(undefined))),
        map((entry) => getDmGmReadScope(entry) === DmGmReadScope.Denied),
        distinctUntilChanged(),
    );
};
