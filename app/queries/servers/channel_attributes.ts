// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {combineLatest, of as of$, type Observable} from 'rxjs';
import {distinctUntilChanged, map, switchMap} from 'rxjs/operators';

import {General, Permissions} from '@constants';
import {CHANNEL_REQUIRED_ATTRIBUTES_ACTIONS_VERSION, PENDING_CHANNEL_ATTRIBUTES_VERSION} from '@constants/versions';
import DatabaseManager from '@database/manager';
import EphemeralStore from '@store/ephemeral_store';
import {isDMorGM} from '@utils/channel';
import {
    EMPTY_TO_ASK,
    channelAttributePermissionsEqual,
    creatableFieldsSignature,
    getCreatableChannelAttributeFields,
    getFixableMissingAttributes,
    getRequiredAttributesToAskForChannel,
    getRequiredAttributesToAskForPendingChannel,
    hasCreationBlockingChannelAttribute,
    requiredAttributesToAskSignature,
    type ChannelAttributeCreateFlags,
    type ChannelAttributeField,
    type ChannelAttributePermissions,
    type RequiredAttributesToAsk,
} from '@utils/channel_attributes';
import {isMinimumServerVersion} from '@utils/helpers';

import {observeChannel} from './channel';
import {
    observeChannelAttributeFields,
    observeChannelAttributesEnabled,
    observeChannelAttributesRequiredEnabled,
    observeClassificationMarkingsEnabled,
    observePropertyValuesByTargetId,
} from './properties';
import {observeCanManageSystem, observePermissionForChannel, observePermissionForChannelRBACOnly} from './role';
import {observeConfigValue} from './system';
import {observeCurrentUser} from './user';

import type {Database} from '@nozbe/watermelondb';
import type ChannelModel from '@typings/database/models/servers/channel';
import type UserModel from '@typings/database/models/servers/user';

const NO_PERMISSIONS: ChannelAttributePermissions = {
    canManageChannelProperties: false,
    canManageChannelRoles: false,
    canManageSystem: false,
};

/**
 * The server checks both the channel-level manage_*_channel_properties gate and the
 * field's permission_values tier (sysadmin: manage_system, admin: manage_channel_roles).
 * Archived channels, DMs and GMs get nothing; mobile does not offer attributes there.
 */
export const observeChannelAttributePermissions = (database: Database, channelId: string): Observable<ChannelAttributePermissions> => {
    return combineLatest([observeChannel(database, channelId), observeCurrentUser(database)]).pipe(
        switchMap(([channel, user]) => {
            if (!channel || !user || channel.deleteAt !== 0 || isDMorGM(channel)) {
                return of$(NO_PERMISSIONS);
            }

            const propertiesPermission = channel.type === General.OPEN_CHANNEL ? Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES : Permissions.MANAGE_PRIVATE_CHANNEL_PROPERTIES;

            return combineLatest([
                observePermissionForChannel(database, channel, user, propertiesPermission, false),
                observePermissionForChannel(database, channel, user, Permissions.MANAGE_CHANNEL_ROLES, false),
                observePermissionForChannel(database, channel, user, Permissions.MANAGE_SYSTEM, false),
            ]).pipe(
                switchMap(([canManageChannelProperties, canManageChannelRoles, canManageSystem]) => of$({
                    canManageChannelProperties,
                    canManageChannelRoles,
                    canManageSystem,
                })),
            );
        }),
        distinctUntilChanged(channelAttributePermissionsEqual),
    );
};

const EMPTY_CREATABLE_FIELDS: ChannelAttributeField[] = [];

const observeCreateInputs = (database: Database): Observable<[ChannelAttributeField[], boolean, ChannelAttributeCreateFlags]> => {
    const flags = combineLatest([
        observeChannelAttributesRequiredEnabled(database),
        observeClassificationMarkingsEnabled(database),
        observeConfigValue(database, 'Version'),
    ]).pipe(
        map(([requiredEnforced, classificationAvailable, version]) => ({
            requiredEnforced,
            classificationAvailable,
            pendingChannelRulesSupported: isMinimumServerVersion(version, ...PENDING_CHANNEL_ATTRIBUTES_VERSION),
        })),
    );

    return combineLatest([
        observeChannelAttributeFields(database),
        observeCurrentUser(database).pipe(switchMap((user) => observeCanManageSystem(database, user))),
        flags,
    ]);
};

export const observeCreatableChannelAttributeFields = (database: Database): Observable<ChannelAttributeField[]> => {
    return observeCreateInputs(database).pipe(
        map(([fields, canManageSystem, flags]) => {
            const creatable = getCreatableChannelAttributeFields(fields, canManageSystem, flags);
            return creatable.length === 0 ? EMPTY_CREATABLE_FIELDS : creatable;
        }),
        map((creatable) => ({creatable, signature: creatableFieldsSignature(creatable)})),
        distinctUntilChanged((a, b) => a.signature === b.signature),
        map(({creatable}) => creatable),
    );
};

export const observeChannelAttributeCreationBlocked = (database: Database): Observable<boolean> => {
    return observeCreateInputs(database).pipe(
        map(([fields, canManageSystem, flags]) => hasCreationBlockingChannelAttribute(fields, canManageSystem, flags)),
        distinctUntilChanged(),
    );
};

const observeRequiredAttributesToAskForMember = (database: Database, channel: ChannelModel, user: UserModel): Observable<RequiredAttributesToAsk> => {
    return combineLatest([
        observeChannelAttributeFields(database),
        observePropertyValuesByTargetId(database, channel.id),
        observeCanManageSystem(database, user),
        observePermissionForChannelRBACOnly(database, channel, user, Permissions.MANAGE_CHANNEL_ROLES, false),
        observePermissionForChannelRBACOnly(database, channel, user, Permissions.READ_CHANNEL, false),
        observeClassificationMarkingsEnabled(database),
    ]).pipe(
        map(([fields, values, canManageSystem, canManageChannelRoles, canReadChannel, classificationAvailable]) => getRequiredAttributesToAskForChannel(
            fields,
            values,
            {canManageSystem, canManageChannelRoles, canReadChannel, isChannelCreator: channel.creatorId === user.id},
            {requiredEnforced: true, classificationAvailable},
        )),
    );
};

/**
 * The missing required attributes a privacy change or unarchive must ask for.
 *
 * Archived channels are included on purpose: unarchive needs them. The tier checks
 * are role-based only, like the server's; render-permission denials gate the
 * actions themselves elsewhere. Servers whose privacy and restore endpoints ignore
 * property_values get nothing, so the actions run as they did before.
 */
export const observeRequiredAttributesToAskForChannel = (database: Database, channelId: string): Observable<RequiredAttributesToAsk> => {
    const enforcedForChannel = combineLatest([observeChannel(database, channelId), observeCurrentUser(database)]).pipe(
        switchMap(([channel, user]) => {
            if (!channel || !user || isDMorGM(channel)) {
                return of$(EMPTY_TO_ASK);
            }
            return observeRequiredAttributesToAskForMember(database, channel, user);
        }),
    );

    const supported = combineLatest([
        observeChannelAttributesRequiredEnabled(database),
        observeConfigValue(database, 'Version'),
    ]).pipe(
        map(([enforced, version]) => enforced && isMinimumServerVersion(version, ...CHANNEL_REQUIRED_ATTRIBUTES_ACTIONS_VERSION)),
        distinctUntilChanged(),
    );

    return supported.pipe(
        switchMap((enforced) => (enforced ? enforcedForChannel : of$(EMPTY_TO_ASK))),
        map((result) => ({result, signature: requiredAttributesToAskSignature(result)})),
        distinctUntilChanged((a, b) => a.signature === b.signature),
        map(({result}) => result),
    );
};

const NO_MISSING_FIELDS: ChannelAttributeField[] = [];

/**
 * The missing required values the viewer can fix on this device, for the in-channel
 * notice and the header placeholders. Like the webapp, only system admins and holders
 * of manage_channel_roles see them, only on active public or private channels, and
 * only once the channel's values have been fetched; until then a local gap may not
 * be a real one.
 */
export const observeFixableMissingChannelAttributes = (database: Database, channelId: string): Observable<ChannelAttributeField[]> => {
    const serverUrl = DatabaseManager.getServerUrlForDatabase(database);
    if (!serverUrl) {
        return of$(NO_MISSING_FIELDS);
    }

    const channel = observeChannel(database, channelId);
    const isAttributeAdminOnFixableChannel = combineLatest([channel, observeCurrentUser(database)]).pipe(
        switchMap(([c, user]) => {
            if (!c || !user || c.deleteAt !== 0 || (c.type !== General.OPEN_CHANNEL && c.type !== General.PRIVATE_CHANNEL)) {
                return of$(false);
            }
            return combineLatest([
                observeCanManageSystem(database, user),
                observePermissionForChannelRBACOnly(database, c, user, Permissions.MANAGE_CHANNEL_ROLES, false),
            ]).pipe(
                map(([canManageSystem, canManageChannelRoles]) => canManageSystem || canManageChannelRoles),
            );
        }),
        distinctUntilChanged(),
    );

    const missing = combineLatest([
        observeRequiredAttributesToAskForChannel(database, channelId),
        channel,
        observeChannelAttributePermissions(database, channelId),
    ]).pipe(
        map(([toAsk, c, permissions]) => getFixableMissingAttributes(toAsk, c, true, permissions)),
    );

    return combineLatest([
        isAttributeAdminOnFixableChannel,
        EphemeralStore.observeChannelAttributeValuesSynced(serverUrl, channelId),
    ]).pipe(
        switchMap(([eligible, synced]) => (eligible && synced ? missing : of$(NO_MISSING_FIELDS))),
        map((fields) => ({fields, signature: creatableFieldsSignature(fields)})),
        distinctUntilChanged((a, b) => a.signature === b.signature),
        map(({fields}) => fields),
    );
};

/**
 * The required attributes a group message conversion must ask for. Fields aren't
 * team-specific, so the result doesn't depend on the target team.
 */
export const observeRequiredAttributesToAskForGroupMessageConversion = (database: Database): Observable<RequiredAttributesToAsk> => {
    const toAsk = observeCreateInputs(database).pipe(
        map(([fields, canManageSystem, flags]) => getRequiredAttributesToAskForPendingChannel(fields, canManageSystem, flags)),
    );

    return observeChannelAttributesEnabled(database).pipe(
        switchMap((enabled) => (enabled ? toAsk : of$(EMPTY_TO_ASK))),
        map((result) => ({result, signature: requiredAttributesToAskSignature(result)})),
        distinctUntilChanged((a, b) => a.signature === b.signature),
        map(({result}) => result),
    );
};
