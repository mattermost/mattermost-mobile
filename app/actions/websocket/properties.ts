// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {channelAttributeWriteLockKey} from '@actions/remote/channel_attributes';
import {accessControlWriteLockKey, fetchAccessControlAttributeFields, fetchChannelAttributeValues} from '@actions/remote/classification';
import {fetchPostAttributeValues, postAttributeWriteLockKey} from '@actions/remote/post_attributes';
import {OWNED_OBJECT_TYPES, type OwnedObjectType} from '@constants/attributes';
import {CHANNEL_ATTRIBUTE_OBJECT_TYPE} from '@constants/channel_attributes';
import {CLASSIFICATIONS_SYSTEM_OBJECT_TYPE} from '@constants/classification';
import {POST_ATTRIBUTE_OBJECT_TYPE} from '@constants/post_attributes';
import DatabaseManager from '@database/manager';
import {getAccessControlGroupId, getPropertyValuesByFieldId, getPropertyValuesByTargetAndField} from '@queries/servers/properties';
import EphemeralStore from '@store/ephemeral_store';
import {getFullErrorMessage} from '@utils/errors';
import {safeParseJSON} from '@utils/helpers';
import {logDebug, logError} from '@utils/log';
import {isPropertyValueTombstone, isWithheldPropertyValue} from '@utils/properties';

import type {PropertyValueModel} from '@database/models/server';
import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';

export async function handlePropertyFieldCreatedOrUpdated(serverUrl: string, msg: WebSocketMessage) {
    const data = msg.data as {property_field?: string; object_type?: string};
    if (!data.property_field) {
        logDebug('handlePropertyFieldCreatedOrUpdated', 'No property_field in WS event');
        return;
    }

    const field = safeParseJSON(data.property_field) as PropertyField | string;
    if (typeof field === 'string') {
        logDebug('handlePropertyFieldCreatedOrUpdated', 'Failed to parse property_field from WS event');
        return;
    }

    try {
        const needsFieldFetch = await EphemeralStore.runExclusive(accessControlWriteLockKey(serverUrl), async () => {
            const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            const models = await operator.handlePropertyFields({fields: [field], prepareRecordsOnly: true});
            await operator.batchRecords(models, 'handlePropertyFieldCreatedOrUpdated', true);

            // The event has no group name, so we can't tell if the field is ours. If our group
            // id is still unknown (last fetch found no fields and cached for an hour), refetch,
            // or the first attribute an admin creates stays hidden for that hour.
            return OWNED_OBJECT_TYPES.has(field.object_type) && !(await getAccessControlGroupId(database));
        });

        // Called after the lock is released: the fetch takes the same lock, so
        // awaiting it from inside would wait on itself forever.
        if (needsFieldFetch) {
            await fetchAccessControlAttributeFields(serverUrl, true);
        }
    } catch (error) {
        logError('handlePropertyFieldCreatedOrUpdated', getFullErrorMessage(error));
    }
}

export async function handlePropertyFieldDeleted(serverUrl: string, msg: WebSocketMessage) {
    const data = msg.data as {field_id?: string; object_type?: string};
    if (!data.field_id) {
        logDebug('handlePropertyFieldDeleted', 'No field_id in WS event');
        return;
    }

    try {
        await EphemeralStore.runExclusive(accessControlWriteLockKey(serverUrl), async () => {
            const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            const models = await operator.handlePropertyFields({fields: [{id: data.field_id, delete_at: Date.now()} as PropertyField], prepareRecordsOnly: true});
            await operator.batchRecords(models, 'handlePropertyFieldDeleted', true);
        });
    } catch (error) {
        logError('handlePropertyFieldDeleted', getFullErrorMessage(error));
    }
}

// Values that write to the same target share a lock with the fetch that reads them, so a
// write cannot land between that fetch's request and its prune. Other targets need none.
function valueLockKey(serverUrl: string, targetType: string, targetId: string) {
    if (targetType === 'channel') {
        return channelAttributeWriteLockKey(serverUrl, targetId);
    }
    if (targetType === POST_ATTRIBUTE_OBJECT_TYPE) {
        return postAttributeWriteLockKey(serverUrl, targetId);
    }
    if (targetType === 'system') {
        return accessControlWriteLockKey(serverUrl);
    }
    return '';
}

// A post list fetched before this write must not apply its older values over it, so each
// websocket write to a post's values notes the time, before it commits.
function markPostValuesTouched(serverUrl: string, targets: Array<{targetType: string; targetId: string}>) {
    for (const {targetType, targetId} of targets) {
        if (targetType === POST_ATTRIBUTE_OBJECT_TYPE) {
            EphemeralStore.markPostAttributeValuesTouched(serverUrl, targetId);
        }
    }
}

// Stamping delete_at is how the operator is told to remove a row; it has no
// delete-by-query path for values. Takes no lock: the caller holds the ones it needs.
async function deleteStoredValues(operator: ServerDataOperator, stale: PropertyValueModel[], description: string) {
    if (!stale.length) {
        return;
    }

    const models = await operator.handlePropertyValues({
        values: stale.map((v) => ({id: v.id, delete_at: Date.now()} as PropertyValue)),
        prepareRecordsOnly: true,
    });
    await operator.batchRecords(models, description, true);
}

// Removes what `lookup` finds. The first lookup only picks the locks of the targets that hold
// a row, so a fetch in flight for one of them commits first. The delete looks up again inside
// its own write: a writer that holds no lock (a post fetch storing a value this clear never
// saw) either committed before that write, and is found, or runs after it.
async function destroyValues(serverUrl: string, database: Database, operator: ServerDataOperator, lookup: () => Promise<PropertyValueModel[]>, description: string) {
    const found = await lookup();
    markPostValuesTouched(serverUrl, found);

    const lockKeys = [...new Set(found.map((value) => valueLockKey(serverUrl, value.targetType, value.targetId)).filter(Boolean))].sort();

    const removeAll = () => database.write(async (writer) => {
        const stale = await lookup();
        if (!stale.length) {
            return;
        }
        markPostValuesTouched(serverUrl, stale);
        const models = await operator.handlePropertyValues({
            values: stale.map((v) => ({id: v.id, delete_at: Date.now()} as PropertyValue)),
            prepareRecordsOnly: true,
        });
        if (models.length) {
            await writer.batch(...models);
        }
    }, description);

    const withLock = (index: number): Promise<void> => {
        const key = lockKeys[index];
        return key ? EphemeralStore.runExclusive(key, () => withLock(index + 1)) : removeAll();
    };
    await withLock(0);
}

// Removes the stored value each event row points at, by its target, field and group, so it
// cannot reach another group's rows. The lookup runs inside the target's lock: a fetch in
// flight holds it, and looking up before that fetch commits would miss the row it is about to
// store.
async function deleteValuesMatching(serverUrl: string, database: Database, operator: ServerDataOperator, rows: Array<PropertyValue<string>>) {
    markPostValuesTouched(serverUrl, rows.map((row) => ({targetType: row.target_type, targetId: row.target_id})));

    for (const row of rows) {
        const removeMatches = async () => {
            const stale = await getPropertyValuesByTargetAndField(database, row.target_id, row.field_id, row.group_id);
            await deleteStoredValues(operator, stale, 'handlePropertyValuesUpdated');
        };
        const lockKey = valueLockKey(serverUrl, row.target_type, row.target_id);
        // eslint-disable-next-line no-await-in-loop -- one target lock at a time, in event order
        await (lockKey ? EphemeralStore.runExclusive(lockKey, removeMatches) : removeMatches());
    }
}

// One forced fetch per object type whose values we store. A type added to OWNED_OBJECT_TYPES
// without an entry here fails to compile, so a withheld or cleared value is never deleted
// without being fetched again.
const REFETCH_VALUES: Record<OwnedObjectType, (serverUrl: string, targetId: string) => Promise<unknown>> = {
    [CHANNEL_ATTRIBUTE_OBJECT_TYPE]: (serverUrl, targetId) => fetchChannelAttributeValues(serverUrl, targetId, true),
    [CLASSIFICATIONS_SYSTEM_OBJECT_TYPE]: (serverUrl) => fetchAccessControlAttributeFields(serverUrl, true),
    [POST_ATTRIBUTE_OBJECT_TYPE]: (serverUrl, targetId) => {
        // The refetch writes the post's values, so a post list fetched before this event is stale.
        EphemeralStore.markPostAttributeValuesTouched(serverUrl, targetId);
        return fetchPostAttributeValues(serverUrl, targetId);
    },
};

const isOwnedObjectType = (type: string | undefined): type is OwnedObjectType => OWNED_OBJECT_TYPES.has(type as PropertyFieldObjectType);

// Called with no lock held: the fetches take the target's lock themselves.
async function refetchTargetValues(serverUrl: string, objectType: string | undefined, targetId: string) {
    if (!isOwnedObjectType(objectType)) {
        logDebug('handlePropertyValuesUpdated', 'Ignoring values refetch for object type', objectType);
        return;
    }
    await REFETCH_VALUES[objectType](serverUrl, targetId);
}

export async function handlePropertyValuesUpdated(serverUrl: string, msg: WebSocketMessage) {
    const data = msg.data as PropertyValuesUpdatedData;
    if (!data.values) {
        return;
    }

    const values = safeParseJSON(data.values) as Array<PropertyValue<string>> | string;
    if (typeof values === 'string') {
        logDebug('handlePropertyValuesUpdated', 'Failed to parse values from WS event');
        return;
    }

    // The server sends this event in five shapes, and they need different writes:
    //
    //   upsert                -> target_id + only the values just written
    //   single delete         -> target_id + one row with only the target, group and field
    //                            ids set: no row id, no delete_at, no value
    //   withheld value        -> a row whose value is {"withheld": true}, for a receiver
    //                            that may not read the real one
    //   all values on target  -> target_id + an empty list
    //   all values on a field -> field_id  + an empty list
    //
    // So a non-empty list is a merge, never authoritative: passing targetId there
    // would prune every other attribute on the channel whenever one is edited. An
    // empty list is the opposite — it carries no ids, so it can only be acted on
    // as a prune, which is why it must not be treated as a no-op.
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

        if (values.length) {
            const tombstones: Array<PropertyValue<string>> = [];
            const withheld: Array<PropertyValue<string>> = [];
            const upserts: Array<PropertyValue<string>> = [];
            for (const value of values) {
                if (isPropertyValueTombstone(value)) {
                    tombstones.push(value);
                } else if (isWithheldPropertyValue(value)) {
                    withheld.push(value);
                } else {
                    upserts.push(value);
                }
            }

            if (upserts.length) {
                const persistValues = async () => {
                    const models = await operator.handlePropertyValues({values: upserts, prepareRecordsOnly: true});
                    await operator.batchRecords(models, 'handlePropertyValuesUpdated', true);
                };
                const targetId = data.target_id ?? upserts[0].target_id;
                const lockTargetType = ['channel', POST_ATTRIBUTE_OBJECT_TYPE, 'system'].find((type) => upserts.some((v) => v.target_type === type)) ?? '';
                markPostValuesTouched(serverUrl, upserts.map((v) => ({targetType: v.target_type, targetId: v.target_id})));
                const lockKey = valueLockKey(serverUrl, lockTargetType, targetId);
                if (lockKey) {
                    await EphemeralStore.runExclusive(lockKey, persistValues);
                } else {
                    await persistValues();
                }
            }

            if (tombstones.length) {
                await deleteValuesMatching(serverUrl, database, operator, tombstones);
            }

            if (withheld.length) {
                // Never stored: what the receiver may read is decided per viewer, so ask the
                // server for our group's values on this target, once however many were withheld.
                const groupId = await getAccessControlGroupId(database);
                const ownWithheld = withheld.filter((v) => v.group_id === groupId);
                for (const v of withheld) {
                    if (v.group_id !== groupId) {
                        logDebug('handlePropertyValuesUpdated', 'withheld value for another group', v.group_id);
                    }
                }
                if (ownWithheld.length) {
                    // Drop what was stored before the value was withheld, so it is not shown
                    // when the refetch is skipped or fails; the refetch restores what the
                    // receiver may still read.
                    await deleteValuesMatching(serverUrl, database, operator, ownWithheld);
                    await refetchTargetValues(serverUrl, data.object_type ?? ownWithheld[0].target_type, data.target_id ?? ownWithheld[0].target_id);
                }
            }
            return;
        }

        if (data.target_id) {
            // The event has no group id, so this clear may belong to another group
            // sharing the table. Refetch our values instead of deleting locally.
            await refetchTargetValues(serverUrl, data.object_type, data.target_id);
            return;
        }

        if (data.field_id) {
            // The event names no posts, so a post fetch in flight can't be told by post: it
            // checks the field instead, even for posts that hold no value of it yet.
            EphemeralStore.markPropertyFieldValuesCleared(serverUrl, data.field_id);

            // Safe to key on the field alone: a value belongs to exactly one field,
            // so this cannot reach another group's rows.
            const fieldId = data.field_id;
            await destroyValues(serverUrl, database, operator, () => getPropertyValuesByFieldId(database, fieldId), 'handlePropertyValuesUpdated');
            return;
        }

        logDebug('handlePropertyValuesUpdated', 'Empty values with no target or field to prune');
    } catch (error) {
        logError('handlePropertyValuesUpdated', getFullErrorMessage(error));
    }
}
