// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q, type Database} from '@nozbe/watermelondb';
import {combineLatest, of as of$, type Observable} from 'rxjs';
import {distinctUntilChanged, map, switchMap} from 'rxjs/operators';

import {License} from '@constants';
import {CHANNEL_ATTRIBUTE_OBJECT_TYPE, FEATURE_FLAG_CHANNEL_ATTRIBUTES, FEATURE_FLAG_CHANNEL_ATTRIBUTES_REQUIRED} from '@constants/channel_attributes';
import {
    CLASSIFICATIONS_FIELD_NAME,
    CLASSIFICATIONS_SYSTEM_OBJECT_TYPE,
    CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID,
    FEATURE_FLAG_CLASSIFICATION_MARKINGS,
} from '@constants/classification';
import {MM_TABLES, SYSTEM_IDENTIFIERS} from '@constants/database';
import {FEATURE_FLAG_POST_ATTRIBUTES, POST_ATTRIBUTE_OBJECT_TYPE, POST_ATTRIBUTES_PROPERTY_GROUP} from '@constants/post_attributes';
import {
    deriveChannelAttributeBanner,
    renderNativeBannerText,
    resolveChannelAttributes,
    resolvedAttributesSignature,
    type ChannelAttributeBannerState,
    type ResolvedChannelAttribute,
} from '@utils/channel_attributes';
import {deriveClassificationBannerState} from '@utils/classification';
import {isMinimumLicenseTier} from '@utils/helpers';
import {isPostAttributeChipVisible, postAttributesSignature, resolvePostAttributes} from '@utils/post_attributes';

import {getConfigValue, getLicense, observeConfigBooleanValue, observeIsMinimumLicenseTier} from './system';
import {observeTeammateNameDisplay, queryUsersById} from './user';

import type {PropertyFieldModel, PropertyValueModel, SystemModel} from '@database/models/server';
import type PostModel from '@typings/database/models/servers/post';
import type UserModel from '@typings/database/models/servers/user';

const {SERVER: {PROPERTY_FIELD, PROPERTY_VALUE, SYSTEM}} = MM_TABLES;

export const getPropertyFieldsByNames = (database: Database, names: string[]) => {
    return database.get<PropertyFieldModel>(PROPERTY_FIELD).query(Q.where('name', Q.oneOf(names))).fetch();
};

export const getPropertyFieldsByGroupId = (database: Database, groupId: string) => {
    return database.get<PropertyFieldModel>(PROPERTY_FIELD).query(Q.where('group_id', groupId)).fetch();
};

export const getPropertyFieldsByIds = (database: Database, ids: string[]) => {
    return database.get<PropertyFieldModel>(PROPERTY_FIELD).query(Q.where('id', Q.oneOf(ids))).fetch();
};

export const getPropertyValuesByFieldId = (database: Database, fieldId: string) => {
    return database.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('field_id', fieldId)).fetch();
};

export const getPropertyValuesByTargetAndField = (database: Database, targetId: string, fieldId: string, groupId: string) => {
    return database.get<PropertyValueModel>(PROPERTY_VALUE).query(
        Q.where('target_id', targetId),
        Q.where('field_id', fieldId),
        Q.where('group_id', groupId),
    ).fetch();
};

/**
 * The object types of the access_control group that are on for this server: the
 * system and channel fields when Classification or ChannelAttributes is on, and the
 * post fields when PostAttributes is on.
 *
 * A pure DB read — no remote I/O — so it belongs in the query layer rather than
 * in the remote action file that imports it.
 */
export const getEnabledAccessControlObjectTypes = async (database: Database): Promise<PropertyFieldObjectType[]> => {
    const [classification, channelAttributes] = await Promise.all([
        getConfigValue(database, FEATURE_FLAG_CLASSIFICATION_MARKINGS),
        getConfigValue(database, FEATURE_FLAG_CHANNEL_ATTRIBUTES),
    ]);

    const types: PropertyFieldObjectType[] = [];
    if (classification === 'true' || channelAttributes === 'true') {
        types.push(CLASSIFICATIONS_SYSTEM_OBJECT_TYPE, CHANNEL_ATTRIBUTE_OBJECT_TYPE);
    }

    if (await isPostAttributesEnabled(database)) {
        types.push(POST_ATTRIBUTE_OBJECT_TYPE);
    }

    return types;
};

/**
 * Whether post attributes are available on this server: the PostAttributes flag plus an
 * Enterprise Advanced licence, the same gate as channel attributes.
 */
export const isPostAttributesEnabled = async (database: Database) => {
    const [flag, enterpriseReady, license] = await Promise.all([
        getConfigValue(database, FEATURE_FLAG_POST_ATTRIBUTES),
        getConfigValue(database, 'BuildEnterpriseReady'),
        getLicense(database),
    ]);

    return flag === 'true' && enterpriseReady === 'true' && isMinimumLicenseTier(license, License.SKU_SHORT_NAME.EnterpriseAdvanced);
};

/**
 * The value of the ?propertyGroup= request parameter that makes the server hydrate posts
 * with their attribute values, or undefined when post attributes are off, so no request
 * asks for them.
 */
export const getPostAttributesPropertyGroup = async (database: Database) => {
    return (await isPostAttributesEnabled(database)) ? POST_ATTRIBUTES_PROPERTY_GROUP : undefined;
};

const EMPTY_FIELDS: PropertyFieldModel[] = [];
const EMPTY_VALUES: PropertyValueModel[] = [];

export const observeClassificationFields = (database: Database) => {
    return observeAccessControlGroupId(database).pipe(
        switchMap((groupId) => {
            if (!groupId) {
                return of$(EMPTY_FIELDS);
            }

            return database.get<PropertyFieldModel>(PROPERTY_FIELD).query(
                Q.where('group_id', groupId),
                Q.where('name', CLASSIFICATIONS_FIELD_NAME),
                Q.where('delete_at', 0),
            ).observeWithColumns(['update_at', 'delete_at', 'attrs']);
        }),
    );
};

export const observePropertyValuesByTargetId = (database: Database, targetId: string) => {
    return observeAccessControlGroupId(database).pipe(
        switchMap((groupId) => {
            if (!groupId) {
                return of$(EMPTY_VALUES);
            }

            return database.get<PropertyValueModel>(PROPERTY_VALUE).query(
                Q.where('group_id', groupId),
                Q.where('target_id', targetId),
                Q.where('delete_at', 0),
            ).observeWithColumns(['value', 'update_at', 'delete_at']);
        }),
    );
};

export const observeClassificationBannerState = (database: Database) => {
    return combineLatest([
        observeClassificationFields(database),
        observePropertyValuesByTargetId(database, CLASSIFICATIONS_SYSTEM_VALUE_TARGET_ID),
    ]).pipe(
        map(([fields, values]) => deriveClassificationBannerState(fields, values)),
        distinctUntilChanged((a, b) => a.visible === b.visible && a.levelName === b.levelName && a.color === b.color),
    );
};

/**
 * Whether channel attributes are available on this server.
 *
 * Gated on the ChannelAttributes flag and an Enterprise Advanced licence. A
 * server that predates the flag does not send it, so the flag read doubles as
 * the version gate for the feature itself. Later API contracts, such as
 * required values on privacy change and restore, still need a version check.
 *
 * Note this is stricter than the server, which gates the access_control group at
 * Enterprise tier. The tighter tier is a product decision; making the two agree
 * needs a feature-scoped check server-side, because the group hook is shared
 * with Custom Profile Attributes and Classification Markings.
 */
export const observeChannelAttributesEnabled = (database: Database) => {
    const flag = observeConfigBooleanValue(database, FEATURE_FLAG_CHANNEL_ATTRIBUTES, false);
    const isLicensed = observeIsMinimumLicenseTier(database, License.SKU_SHORT_NAME.EnterpriseAdvanced);

    return combineLatest([flag, isLicensed]).pipe(
        map(([enabled, licensed]) => enabled && licensed),
        distinctUntilChanged(),
    );
};

export const observePostAttributesEnabled = (database: Database) => {
    const flag = observeConfigBooleanValue(database, FEATURE_FLAG_POST_ATTRIBUTES, false);
    const isLicensed = observeIsMinimumLicenseTier(database, License.SKU_SHORT_NAME.EnterpriseAdvanced);

    return combineLatest([flag, isLicensed]).pipe(
        map(([enabled, licensed]) => enabled && licensed),
        distinctUntilChanged(),
    );
};

/**
 * The flag is a kill switch: with it off the server enforces nothing, even on
 * fields that carry required=true.
 */
export const observeChannelAttributesRequiredEnabled = (database: Database) => {
    const required = observeConfigBooleanValue(database, FEATURE_FLAG_CHANNEL_ATTRIBUTES_REQUIRED, false);

    return combineLatest([observeChannelAttributesEnabled(database), required]).pipe(
        map(([enabled, requiredEnabled]) => enabled && requiredEnabled),
        distinctUntilChanged(),
    );
};

// The server also requires an Enterprise licence; callers already sit behind
// the Enterprise Advanced gate of observeChannelAttributesEnabled.
export const observeClassificationMarkingsEnabled = (database: Database) => {
    return observeConfigBooleanValue(database, FEATURE_FLAG_CLASSIFICATION_MARKINGS, false);
};

/**
 * The resolved id of the access_control property group, or '' before anything has
 * learned it. Persisted in the System table, so it survives a restart and is
 * available offline.
 */
export const observeAccessControlGroupId = (database: Database) => {
    return database.get<SystemModel>(SYSTEM).query(
        Q.where('id', SYSTEM_IDENTIFIERS.ACCESS_CONTROL_GROUP_ID),
    ).observeWithColumns(['value']).pipe(
        map((systems) => (systems[0]?.value as string | undefined) ?? ''),
        distinctUntilChanged(),
    );
};

export const getAccessControlGroupId = async (database: Database) => {
    const systems = await database.get<SystemModel>(SYSTEM).query(
        Q.where('id', SYSTEM_IDENTIFIERS.ACCESS_CONTROL_GROUP_ID),
    ).fetch();

    return (systems[0]?.value as string | undefined) ?? '';
};

/**
 * Every channel attribute definition, scoped to the access_control group.
 *
 * The group scope is not optional. Property rows carry a group_id but nothing
 * maps a group name to it locally, and managed channel categories also stores
 * channel-object fields in this table — so filtering on object_type alone would
 * treat a sidebar category field as a channel attribute.
 */
export const observeChannelAttributeFields = (database: Database) => {
    return observeAccessControlGroupId(database).pipe(
        switchMap((groupId) => {
            if (!groupId) {
                return of$(EMPTY_FIELDS);
            }

            return database.get<PropertyFieldModel>(PROPERTY_FIELD).query(
                Q.where('group_id', groupId),
                Q.where('object_type', CHANNEL_ATTRIBUTE_OBJECT_TYPE),
                Q.where('delete_at', 0),

            // update_at alone misses a permission_values patch in the same millisecond.
            ).observeWithColumns(['update_at', 'delete_at', 'attrs', 'permission_values']);
        }),
    );
};

/**
 * Every channel attribute paired with this channel's value, in display order.
 *
 * Ordering happens in JS rather than in the query: attrs is a JSON string column,
 * so sort_order is not reachable from SQL.
 */
export const observeResolvedChannelAttributes = (
    database: Database,
    channelId: string,
): Observable<ResolvedChannelAttribute[]> => {
    return combineLatest([
        observeChannelAttributeFields(database),
        observePropertyValuesByTargetId(database, channelId),
    ]).pipe(
        map(([fields, values]) => {
            const attributes = resolveChannelAttributes(fields, values);

            // Snapshot; see resolvedAttributesSignature.
            return {attributes, signature: resolvedAttributesSignature(attributes)};
        }),
        distinctUntilChanged((a, b) => a.signature === b.signature),
        map(({attributes}) => attributes),
    );
};

/**
 * Every post attribute definition, scoped to the access_control group for the same
 * reason as observeChannelAttributeFields.
 */
export const observePostAttributeFields = (database: Database) => {
    return observeAccessControlGroupId(database).pipe(
        switchMap((groupId) => {
            if (!groupId) {
                return of$(EMPTY_FIELDS);
            }

            return database.get<PropertyFieldModel>(PROPERTY_FIELD).query(
                Q.where('group_id', groupId),
                Q.where('object_type', POST_ATTRIBUTE_OBJECT_TYPE),
                Q.where('delete_at', 0),
            ).observeWithColumns(['update_at', 'delete_at', 'attrs', 'permission_values']);
        }),
    );
};

/**
 * The post attributes this post has a value for, in display order. With `includeUnset`, every
 * post attribute the user can see, the ones without a value included.
 */
export const observeResolvedPostAttributes = (
    database: Database,
    postId: string,
    includeUnset = false,
): Observable<ResolvedChannelAttribute[]> => {
    return combineLatest([
        observePostAttributeFields(database),
        observePropertyValuesByTargetId(database, postId),
    ]).pipe(
        map(([fields, values]) => {
            const attributes = resolvePostAttributes(fields, values, includeUnset);

            // Snapshot; see postAttributesSignature.
            return {attributes, signature: postAttributesSignature(attributes)};
        }),
        distinctUntilChanged((a, b) => a.signature === b.signature),
        map(({attributes}) => attributes),
    );
};

/**
 * Whether the server could not load the post's values: the ones we hold may be stale.
 */
export const observePostAttributesUnavailable = (post: PostModel) => {
    return post.observe().pipe(map((p) => p.metadata?.property_values_unavailable === true));
};

/**
 * Whether the post has something to show in its Attributes sheet: a value that earns a chip, or
 * the server's word that it could not load them. False while post attributes are off.
 */
export const observePostHasAttributesToShow = (database: Database, post: PostModel) => {
    return observePostAttributesEnabled(database).pipe(
        switchMap((enabled) => {
            if (!enabled) {
                return of$(false);
            }

            return combineLatest([
                observeResolvedPostAttributes(database, post.id).pipe(map((attributes) => attributes.some(isPostAttributeChipVisible))),
                observePostAttributesUnavailable(post),
            ]).pipe(map(([hasValues, unavailable]) => hasValues || unavailable));
        }),
        distinctUntilChanged(),
    );
};

const NO_USERS = {users: [] as UserModel[], teammateNameDisplay: ''};

/**
 * The users that user and multiuser attributes name, and the display setting that says how to
 * write their names.
 */
export const observePostAttributeUserInfo = (database: Database, userIds: string[]) => {
    if (!userIds.length) {
        return of$(NO_USERS);
    }

    return combineLatest([
        queryUsersById(database, userIds).observeWithColumns(['username', 'first_name', 'last_name', 'nickname']),
        observeTeammateNameDisplay(database),
    ]).pipe(map(([users, teammateNameDisplay]) => ({users, teammateNameDisplay})));
};

export const observeChannelAttributeBanner = (
    database: Database,
    channelId: string,
    bannerInfo?: ChannelBannerInfo,
): Observable<ChannelAttributeBannerState> => {
    return combineLatest([
        observeChannelAttributeFields(database),
        observePropertyValuesByTargetId(database, channelId),
        observeChannelAttributesEnabled(database),
    ]).pipe(
        map(([fields, values, attributesEnabled]) => ({
            ...deriveChannelAttributeBanner(fields, values, bannerInfo, attributesEnabled),
            nativeText: renderNativeBannerText(fields, values, bannerInfo?.text, attributesEnabled),
        })),
        distinctUntilChanged((a, b) => a.hasBanner === b.hasBanner &&
            a.banner?.text === b.banner?.text &&
            a.banner?.background_color === b.banner?.background_color &&
            a.nativeText === b.nativeText),
    );
};
