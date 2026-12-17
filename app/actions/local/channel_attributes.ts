// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {OWNED_OBJECT_TYPES} from '@constants/channel_attributes';
import {CLASSIFICATIONS_FIELD_NAME} from '@constants/classification';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import {getAccessControlGroupId, getEnabledAccessControlObjectTypes, getPropertyFieldsByGroupId, getPropertyFieldsByNames} from '@queries/servers/properties';
import {getFullErrorMessage} from '@utils/errors';
import {logError} from '@utils/log';

/**
 * Clears the local definitions of the given object types (all the owned ones by
 * default) for this group.
 *
 * The group ID is cleared only when no owned field is left afterwards and no
 * owned object type is still enabled, since it is what every observer scopes by.
 *
 * The classification field is a safe fallback for recovering the group ID when
 * the System record is missing. Object type alone is not safe because other
 * property groups also store channel fields.
 */
export async function removeStoredFields(serverUrl: string, objectTypes: PropertyFieldObjectType[] = [...OWNED_OBJECT_TYPES]) {
    const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
    let groupId = await getAccessControlGroupId(database);
    if (!groupId) {
        const classificationFields = await getPropertyFieldsByNames(database, [CLASSIFICATIONS_FIELD_NAME]);
        const candidateGroupIds = new Set(classificationFields.map((field) => field.groupId).filter(Boolean));
        if (candidateGroupIds.size === 1) {
            groupId = [...candidateGroupIds][0];
        }
    }

    const candidates = groupId ? await getPropertyFieldsByGroupId(database, groupId) : [];

    // Narrowed to the object types this feature owns. The group is shared — user
    // and session fields live in it too — and those belong to other features that
    // are not being turned off here.
    const owned = candidates.filter((f) => OWNED_OBJECT_TYPES.has(f.objectType as PropertyFieldObjectType));
    const stale = owned.filter((f) => objectTypes.includes(f.objectType as PropertyFieldObjectType));

    const fieldModels = stale.length ? await operator.handlePropertyFields({
        fields: stale.map((f) => ({id: f.id, delete_at: Date.now()} as PropertyField)),
        prepareRecordsOnly: true,
    }) : [];

    // One batch, so a failed write never clears the group id but keeps its fields.
    const clearGroupId = stale.length === owned.length && !(await getEnabledAccessControlObjectTypes(database)).length;
    const systemModels = clearGroupId ? await operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.ACCESS_CONTROL_GROUP_ID, value: ''}],
        prepareRecordsOnly: true,
    }) : [];

    await operator.batchRecords([...fieldModels, ...systemModels], 'removeStoredFields', true);
}

export async function setAccessControlGroupId(serverUrl: string, groupId: string) {
    try {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.ACCESS_CONTROL_GROUP_ID, value: groupId}],
            prepareRecordsOnly: false,
        });

        return {data: true};
    } catch (error) {
        logError('setAccessControlGroupId', getFullErrorMessage(error));
        return {error};
    }
}
