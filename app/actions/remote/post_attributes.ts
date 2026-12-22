// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {resyncStaleOptions} from '@actions/remote/classification';
import {forceLogoutIfNecessary} from '@actions/remote/session';
import {ACCESS_CONTROL_GROUP_NAME} from '@constants/channel_attributes';
import {POST_ATTRIBUTE_OBJECT_TYPE} from '@constants/post_attributes';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {getPostById} from '@queries/servers/post';
import {getAccessControlGroupId, isPostAttributesEnabled} from '@queries/servers/properties';
import EphemeralStore from '@store/ephemeral_store';
import {getFullErrorMessage} from '@utils/errors';
import {logDebug, logError} from '@utils/log';

import type PostModel from '@typings/database/models/servers/post';

export const postAttributeWriteLockKey = (serverUrl: string, postId: string) => `post-attributes:${serverUrl}:${postId}`;

// The values of a field whose values were all cleared at or after the request started are older
// than the clear, so they are not stored.
function dropClearedFields(serverUrl: string, values: Array<PropertyValue<unknown>>, requestedAt: number) {
    return values.filter((value) => EphemeralStore.getPropertyFieldValuesClearedAt(serverUrl, value.field_id) < requestedAt);
}

function markValuesAvailable(post: PostModel) {
    post.metadata = {...post.metadata, property_values_unavailable: false};
}

async function doFetch(serverUrl: string, postId: string): Promise<{error?: unknown}> {
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

        if (!(await isPostAttributesEnabled(database))) {
            logDebug('fetchPostAttributeValues', 'post attributes are off; skipping fetch');
            return {};
        }

        // Posts we don't hold get their values when they are fetched.
        if (!(await getPostById(database, postId))) {
            logDebug('fetchPostAttributeValues', 'post is not stored; skipping fetch');
            return {};
        }

        const client = NetworkManager.getClient(serverUrl);

        // The lock covers the request too, or an older response could commit after a newer
        // websocket update and prune it as stale.
        const values = await EphemeralStore.runExclusive(postAttributeWriteLockKey(serverUrl, postId), async () => {
            const requestedAt = Date.now();
            const response = await client.getPropertyValues<unknown>(ACCESS_CONTROL_GROUP_NAME, POST_ATTRIBUTE_OBJECT_TYPE, postId);

            let fetched: Array<PropertyValue<unknown>> = [];
            await database.write(async (writer) => {
                // Deleting a post or clearing a field doesn't take this post's lock. Writes run
                // one at a time, so checking here means either change landed already (and is
                // seen) or runs after these values (and removes them).
                const post = await getPostById(database, postId);
                if (!post) {
                    logDebug('fetchPostAttributeValues', 'post was deleted during the fetch; not storing its values');
                    return;
                }
                fetched = dropClearedFields(serverUrl, response, requestedAt);

                // Other groups store per-post values in this table, so the prune is scoped to
                // our group id, and skipped (upsert only) until it is known.
                const groupId = await getAccessControlGroupId(database);
                const models = await operator.handlePropertyValues({
                    values: fetched,
                    ...(groupId ? {targetId: postId, groupId} : {}),
                    prepareRecordsOnly: true,
                });

                // The server answered with this post's values, so they are no longer unavailable;
                // otherwise only a hydrated fetch of the post would clear the flag.
                if (post.metadata?.property_values_unavailable) {
                    models.push(post.prepareUpdate(markValuesAvailable));
                }
                if (models.length) {
                    await writer.batch(...models);
                }
            }, 'fetchPostAttributeValues');
            return fetched;
        });

        await resyncStaleOptions(serverUrl, database, values);
        return {};
    } catch (error) {
        logError('fetchPostAttributeValues', 'Failed to fetch post attribute values', getFullErrorMessage(error));
        forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }
}

/**
 * Refetches one post's attribute values, for a websocket event that says they changed in a
 * way the event can't describe. Only for a post we hold. Calls for the same post are not
 * merged: each one queues on the post's lock, so the last read starts after the last event.
 */
export function fetchPostAttributeValues(serverUrl: string, postId: string) {
    return doFetch(serverUrl, postId);
}

const resyncing = new Set<string>();

/**
 * Forces one field refetch when a post's value names an option the stored fields don't
 * have, the way a channel's values do. Posts share the fields, so concurrent posts with
 * the same missing option wait on one refetch.
 */
export async function resyncPostAttributeOptions(serverUrl: string, unresolved: Array<{fieldId: string; optionIds: string[]}>) {
    const pending = unresolved.map(({fieldId, optionIds}) => ({
        fieldId,
        optionIds: optionIds.filter((optionId) => !resyncing.has(`${serverUrl}:${fieldId}:${optionId}`)),
    })).filter(({optionIds}) => optionIds.length);
    if (!pending.length) {
        return;
    }

    const keys = pending.flatMap(({fieldId, optionIds}) => optionIds.map((optionId) => `${serverUrl}:${fieldId}:${optionId}`));
    keys.forEach((key) => resyncing.add(key));
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        await resyncStaleOptions(serverUrl, database, pending.map(({fieldId, optionIds}) => ({field_id: fieldId, value: optionIds})));
    } catch (error) {
        logError('resyncPostAttributeOptions', getFullErrorMessage(error));
    } finally {
        keys.forEach((key) => resyncing.delete(key));
    }
}
