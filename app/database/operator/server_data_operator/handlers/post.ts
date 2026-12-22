// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q} from '@nozbe/watermelondb';

import {ActionType} from '@constants';
import {MM_TABLES} from '@constants/database';
import {PostTypes} from '@constants/post';
import {buildDraftKey} from '@database/operator/server_data_operator/comparators';
import {
    transformDraftRecord,
    transformPostInThreadRecord,
    transformPostRecord,
    transformPostsInChannelRecord,
    transformSchedulePostsRecord,
} from '@database/operator/server_data_operator/transformers/post';
import {getRawRecordPairs, getUniqueRawsBy, getValidRecordsForUpdate} from '@database/operator/utils/general';
import {createPostsChain, getPostListEdges} from '@database/operator/utils/post';
import {getAccessControlGroupId} from '@queries/servers/properties';
import {queryScheduledPostsForTeam} from '@queries/servers/scheduled_post';
import {getCurrentTeamId, isRedactionEnforced} from '@queries/servers/system';
import FileModel from '@typings/database/models/servers/file';
import ScheduledPostModel from '@typings/database/models/servers/scheduled_post';
import {isUnrevealedBoRPost} from '@utils/bor';
import {safeParseJSON} from '@utils/helpers';
import {logDebug, logWarning} from '@utils/log';

import {shouldUpdateScheduledPostRecord} from '../comparators/scheduled_post';

import type ServerDataOperatorBase from '.';
import type {PropertyValueModel} from '@database/models/server';
import type {PropertiesHandlerMix} from '@database/operator/server_data_operator/handlers/properties';
import type Database from '@nozbe/watermelondb/Database';
import type Model from '@nozbe/watermelondb/Model';
import type {HandleDraftArgs, HandleFilesArgs, HandlePostsArgs, HandlePostsResult, HandleScheduledPostErrorCodeArgs, HandleScheduledPostsArgs, PostWithRedactionEpoch, RecordPair, RevokedFile} from '@typings/database/database';
import type DraftModel from '@typings/database/models/servers/draft';
import type PostModel from '@typings/database/models/servers/post';
import type PostsInChannelModel from '@typings/database/models/servers/posts_in_channel';
import type PostsInThreadModel from '@typings/database/models/servers/posts_in_thread';
import type ReactionModel from '@typings/database/models/servers/reaction';

const {
    DRAFT,
    POST,
    POSTS_IN_CHANNEL,
    POSTS_IN_THREAD,
    PROPERTY_VALUE,
    SCHEDULED_POST,
} = MM_TABLES.SERVER;

type PostActionType = keyof typeof ActionType.POSTS;

export interface PostHandlerMix {
    handleScheduledPosts: ({actionType, scheduledPosts, includeDirectChannelPosts, prepareRecordsOnly}: HandleScheduledPostsArgs) => Promise<ScheduledPostModel[]>;
    handleUpdateScheduledPostErrorCode: ({scheduledPostId, errorCode, prepareRecordsOnly}: HandleScheduledPostErrorCodeArgs) => Promise<ScheduledPostModel>;
    handleDraft: ({drafts, prepareRecordsOnly}: HandleDraftArgs) => Promise<DraftModel[]>;
    handleFiles: ({files, prepareRecordsOnly}: HandleFilesArgs) => Promise<FileModel[]>;
    handlePosts: ({actionType, order, posts, previousPostId, prepareRecordsOnly}: HandlePostsArgs) => Promise<HandlePostsResult>;
    handlePostsInChannel: (posts: Post[]) => Promise<void>;
    handlePostsInThread: (rootPosts: PostsInThread[]) => Promise<void>;

    handleReceivedPostsInChannel: (posts: Post[], prepareRecordsOnly?: boolean) => Promise<PostsInChannelModel[]>;
    handleReceivedPostsInChannelSince: (posts: Post[], prepareRecordsOnly?: boolean) => Promise<PostsInChannelModel[]>;
    handleReceivedPostsInChannelBefore: (posts: Post[], prepareRecordsOnly?: boolean) => Promise<PostsInChannelModel[]>;
    handleReceivedPostsInChannelAfter: (posts: Post[], prepareRecordsOnly?: boolean) => Promise<PostsInChannelModel[]>;
    handleReceivedPostForChannel: (post: Post, prepareRecordsOnly?: boolean) => Promise<PostsInChannelModel[]>;

    handleReceivedPostsInThread: (postsMap: Record<string, Post[]>, prepareRecordsOnly?: boolean) => Promise<PostsInThreadModel[]>;
}

const mergePostInChannelChunks = async (newChunk: PostsInChannelModel, existingChunks: PostsInChannelModel[]) => {
    let newChunkUpdated = false;
    const result: PostsInChannelModel[] = [];
    for (const chunk of existingChunks) {
        // Exit early if there is no possibility of any other intersection
        if (chunk.latest < newChunk.earliest) {
            break;
        }

        // omit the current chunk
        if (chunk.id === newChunk.id) {
            continue;
        }

        // delete contained chunks
        if (newChunk.earliest <= chunk.earliest && newChunk.latest >= chunk.latest) {
            result.push(chunk.prepareDestroyPermanently());
            continue;
        }

        // fuse with any other chunk it intersect with
        if (
            (newChunk.earliest <= chunk.earliest && newChunk.latest >= chunk.earliest) ||
            (newChunk.latest >= chunk.latest && newChunk.earliest >= chunk.earliest)
        ) {
            newChunkUpdated = true;

            // We may be updating this record several times, but our patches in the WatermelonDB library
            // should handle that gracefully.
            newChunk.prepareUpdate((r) => {
                r.earliest = Math.min(r.earliest, chunk.earliest);
                r.latest = Math.max(r.latest, chunk.latest);
            });
            result.push(chunk.prepareDestroyPermanently());
        }
    }

    if (newChunkUpdated) {
        // We may be adding this record twice in the caller if prepareRecordsOnly is true, but our patches in
        // the WatermelonDB library should handle that gracefully.
        result.push(newChunk);
    }

    return result;
};

export const exportedForTest = {
    mergePostInChannelChunks,
    isNewerRedactionGeneration,
    shouldUpdateForBoRPost,
    shouldUpdateForRedaction,
};

/**
 * A response dispatched under epoch G1 can arrive after one dispatched under G2 was stored. Such posts
 * are left exactly as G2 stored them, row and records alike: clamping only the epoch would label a
 * record verified at G2 while it carries G1's metadata. The next fetch re-delivers the current state.
 */
async function getSupersededPostIds(database: Database, posts: Post[], epoch?: number): Promise<Set<string>> {
    if (epoch === undefined) {
        return new Set();
    }

    const stored = await database.get<PostModel>(POST).query(
        Q.where('id', Q.oneOf(posts.map((p) => p.id))),
        Q.where('redaction_verified_epoch', Q.gt(epoch)),
    ).fetch();
    return new Set(stored.map((p) => p.id));
}

/**
 * Whether the stored linked post lets an embed copy of it write file rows. The server caches embeds,
 * so a copy can still list a file an edit has since removed. A newer stored decision wins, and a stored
 * denial only yields to a copy from a strictly newer epoch: at the same epoch, or stored without one
 * (epoch 0), the two answers cannot be ordered, so the denial wins.
 */
function isEmbedCopyCurrent(linked: PostModel, copy: Post, epoch?: number): boolean {
    if (linked.deleteAt > 0 || copy.update_at < linked.updateAt) {
        return false;
    }

    // Only reached while nothing is redacted, so the copy is the server's current answer.
    if (epoch === undefined) {
        return true;
    }

    const storedEpoch = linked.redactionVerifiedEpoch;
    if (storedEpoch > epoch) {
        return false;
    }

    if ((linked.metadata?.redacted_file_count ?? 0) === 0) {
        return true;
    }

    return storedEpoch > 0 && storedEpoch < epoch;
}

/**
 * A permalink embed carries the linked post's files as the server just judged them for this user, so
 * it restores rows a denial destroyed, or that a payload without metadata (a thread) never wrote,
 * without re-fetching the linked post. It is only a copy: the linked post's own metadata wins whenever
 * that post is in the batch, and the stored linked post decides whether the copy is current. Rows are
 * only written for a linked post we hold: nothing else would ever clean them up, data retention
 * included, and the preview renders nothing without the post.
 */
async function getTrustedPermalinkEmbedFiles(database: Database, embeds: PermalinkEmbedData[], batchPostIds: Set<string>, epoch?: number): Promise<FileInfo[]> {
    const candidates = embeds.filter((e) => (
        e.post_id &&
        e.post?.metadata?.files?.length &&
        !batchPostIds.has(e.post_id) &&
        (e.post?.delete_at ?? 0) === 0 &&
        (e.post?.metadata?.redacted_file_count ?? 0) === 0
    ));
    if (!candidates.length) {
        return [];
    }

    // Without an epoch the payload is only an honest "allowed" while nothing is redacted; a
    // notification fetched before a denial must not restore what the denial removed.
    if (epoch === undefined && await isRedactionEnforced(database)) {
        return [];
    }

    const stored = await database.get<PostModel>(POST).query(
        Q.where('id', Q.oneOf([...new Set(candidates.map((e) => e.post_id))])),
    ).fetch();
    const storedById = new Map(stored.map((p) => [p.id, p]));

    // Keyed by id: several hosts can embed the same linked post, and processRecords does not dedupe.
    const files = new Map<string, FileInfo>();
    for (const embed of candidates) {
        const copy = embed.post as Post;
        const linked = storedById.get(embed.post_id);
        if (!linked || !isEmbedCopyCurrent(linked, copy, epoch)) {
            continue;
        }

        // A row is owned by its post_id, so a file filed under another post would bypass precedence.
        for (const file of copy.metadata?.files ?? []) {
            if (file.id && file.post_id === embed.post_id) {
                files.set(file.id, file);
            }
        }
    }

    return Array.from(files.values());
}

/**
 * Re-verifying a post whose access did not change returns it with the same update_at and redaction
 * metadata, so without this the newer epoch is never stored and the post stays unverified for good.
 * An older update_at is still refused: a newer epoch must not roll back an edit.
 */
function isNewerRedactionGeneration(e: PostModel, n: Post): boolean {
    const incoming = (n as PostWithRedactionEpoch).redaction_verified_epoch;
    if (incoming === undefined) {
        return false;
    }
    return incoming > (e.redactionVerifiedEpoch ?? 0) && n.update_at >= e.updateAt;
}

function shouldUpdateForBoRPost(e: PostModel, n: Post): boolean {
    const bothBoRPost = e.type === PostTypes.BURN_ON_READ && n.type === PostTypes.BURN_ON_READ;
    if (!bothBoRPost) {
        return false;
    }

    const borPostGotRevealed = isUnrevealedBoRPost(e) && !isUnrevealedBoRPost(n);
    const borPostGotReadByAll = e.metadata?.expire_at === undefined && n.metadata?.expire_at !== undefined;

    // Since a user can't un-see a BoR post, we consider an update if the recipients list length has changed
    const borRecipientsUpdated = (e.metadata?.recipients || []).length !== (n.metadata?.recipients || []).length;
    return borPostGotRevealed || borRecipientsUpdated || borPostGotReadByAll;
}

/**
 * ABAC file-access decisions are made at render time and bump no post row, so `update_at` is
 * unchanged when a post's attachments become (in)accessible. Compare the redaction state
 * explicitly, both for the post itself and for the permalink previews it embeds — the server
 * recalculates embedded post metadata per user on every channel fetch.
 */
function shouldUpdateForRedaction(e: PostModel, n: Post): boolean {
    // No metadata says nothing about attachments: thread payloads carry their root post without it.
    if (!n.metadata) {
        return false;
    }

    if ((n.metadata.redacted_file_count ?? 0) !== (e.metadata?.redacted_file_count ?? 0)) {
        return true;
    }

    const newEmbeds = n.metadata?.embeds ?? [];
    if (!newEmbeds.length) {
        return false;
    }

    // Keyed by the linked post id: embed order is not contractual, and unrelated embeds
    // (an opengraph preview resolving) must not be read as a redaction change.
    const oldCounts = new Map<string, number>();
    for (const embed of e.metadata?.embeds ?? []) {
        if (embed.type === 'permalink') {
            const data = embed.data as PermalinkEmbedData | undefined;
            if (data?.post_id) {
                oldCounts.set(data.post_id, data.post?.metadata?.redacted_file_count ?? 0);
            }
        }
    }

    for (const embed of newEmbeds) {
        if (embed.type !== 'permalink') {
            continue;
        }

        const data = embed.data as PermalinkEmbedData | undefined;
        if (!data?.post_id) {
            continue;
        }

        // A permalink the stored post did not have yet counts as a change: its files are
        // rendered from this embed, so it must be persisted for the preview to be correct.
        const oldCount = oldCounts.get(data.post_id);
        if (oldCount === undefined || oldCount !== (data.post?.metadata?.redacted_file_count ?? 0)) {
            return true;
        }
    }

    return false;
}

/**
 * The server stamps property_values_unavailable on a post per request and never moves update_at,
 * so a refetch whose only change is that flag would be dropped. Only a payload that carries the
 * flag counts: one without it (search, a websocket event) says nothing about the values.
 */
function shouldUpdateForUnavailableValues(e: PostModel, n: Post): boolean {
    return Boolean(n.metadata) &&
        'property_values_unavailable' in n.metadata &&
        n.metadata.property_values_unavailable !== e.metadata?.property_values_unavailable;
}

/**
 * A write without an epoch (a natively fetched notification payload, a local mutation) keeps the
 * stored stamp, which is only safe while it leaves the redaction state alone. When it changes that
 * state the stamp would vouch for a decision it never saw: an allowed payload fetched before a denial
 * and stored after it would render its files as verified. Such posts drop to epoch 0 instead, so they
 * stay hidden until a sanitized response re-checks them.
 */
async function resetEpochForUnstampedRedactionChanges(database: Database, posts: Post[]) {
    const candidates = posts.filter((p) => p.metadata && (
        Boolean(p.file_ids?.length) ||
        (p.metadata.redacted_file_count ?? 0) > 0 ||
        Boolean(p.metadata.embeds?.some((embed) => embed.type === 'permalink'))
    ));
    if (!candidates.length) {
        return;
    }

    // A stored stamp of 0 has nothing to reset.
    const stored = await database.get<PostModel>(POST).query(
        Q.where('id', Q.oneOf(candidates.map((p) => p.id))),
        Q.where('redaction_verified_epoch', Q.gt(0)),
    ).fetch();
    if (!stored.length) {
        return;
    }
    const storedById = new Map(stored.map((p) => [p.id, p]));
    for (const post of posts) {
        const existing = storedById.get(post.id);
        if (existing && shouldUpdateForRedaction(existing, post)) {
            (post as PostWithRedactionEpoch).redaction_verified_epoch = 0;
        }
    }
}

// handlePosts stores the attribute values it takes out of posts through handlePropertyValues, which
// the operator mixes in from PropertiesHandler.
const PostHandler = <TBase extends Constructor<ServerDataOperatorBase & PropertiesHandlerMix>>(superclass: TBase) => class extends superclass {
    /**
     * handleScheduledPosts: Handler responsible for the Create/Update operations occurring the SchedulePost table from the 'Server' schema
     * @param {HandleScheduledPostsArgs} ScheduledPostsArgs
     * @returns {Promise<ScheduledPostModel[]>}
     */
    handleScheduledPosts = async ({actionType, scheduledPosts, includeDirectChannelPosts, prepareRecordsOnly}: HandleScheduledPostsArgs): Promise<ScheduledPostModel[]> => {
        const database: Database = this.database;
        const scheduledPostsToDelete: ScheduledPostModel[] = [];
        const scheduledPostsToCreateAndUpdate: ScheduledPostModel[] = [];

        const currentTeamId = await getCurrentTeamId(database);

        switch (actionType) {
            case ActionType.SCHEDULED_POSTS.DELETE_SCHEDULED_POST: {
                const toDeleteIds = scheduledPosts?.map((post) => post.id) || [];
                if (toDeleteIds.length > 0) {
                    scheduledPostsToDelete.push(...await this._deleteScheduledPostByIds(toDeleteIds, true));
                }
                break;
            }

            case ActionType.SCHEDULED_POSTS.CREATE_OR_UPDATED_SCHEDULED_POST: {
                const createOrUpdateRawValues = getUniqueRawsBy({raws: scheduledPosts ?? [], key: 'id'}) as ScheduledPost[];
                scheduledPostsToCreateAndUpdate.push(...await this._createOrUpdateScheduledPost(createOrUpdateRawValues, true));
                break;
            }

            case ActionType.SCHEDULED_POSTS.RECEIVED_ALL_SCHEDULED_POSTS: {
                const idsFromServer = new Set(scheduledPosts?.map((post) => post.id) || []);
                const existingScheduledPosts = await queryScheduledPostsForTeam(database, currentTeamId, includeDirectChannelPosts).fetch();
                const deletedScheduledPostIds = existingScheduledPosts.
                    filter((post) => !idsFromServer.has(post.id)).
                    map((post) => post.id);

                if (deletedScheduledPostIds.length > 0) {
                    scheduledPostsToDelete.push(...await this._deleteScheduledPostByIds(deletedScheduledPostIds, true));
                }

                if (scheduledPosts?.length) {
                    const createOrUpdateRawValues = getUniqueRawsBy({raws: scheduledPosts ?? [], key: 'id'}) as ScheduledPost[];
                    scheduledPostsToCreateAndUpdate.push(...await this._createOrUpdateScheduledPost(createOrUpdateRawValues, true));
                }
                break;
            }
        }

        const batch: ScheduledPostModel[] = [...scheduledPostsToDelete, ...scheduledPostsToCreateAndUpdate];
        if (!prepareRecordsOnly && batch.length) {
            await this.batchRecords(batch, 'handleScheduledPosts');
        }

        return batch;
    };

    handleUpdateScheduledPostErrorCode = async ({scheduledPostId, errorCode, prepareRecordsOnly}: HandleScheduledPostErrorCodeArgs) => {
        const database: Database = this.database;
        const scheduledPost = await database.get<ScheduledPostModel>(SCHEDULED_POST).find(scheduledPostId);

        if (!scheduledPost) {
            logWarning(
                `Scheduled Post with id ${scheduledPostId} not found in the database`,
            );
            return null;
        }

        const updatedScheduledPost = scheduledPost.prepareUpdate((record) => {
            record.errorCode = errorCode;
            record.updateAt = scheduledPost.updateAt; // We don't want to update the updateAt field as prepareUpdate will do it if it is not set
        });

        if (!prepareRecordsOnly) {
            await this.batchRecords([updatedScheduledPost], 'handleScheduledPostErrorCode');
        }

        return updatedScheduledPost;
    };

    _createOrUpdateScheduledPost = async (scheduledPosts: ScheduledPost[], prepareRecordsOnly = false): Promise<ScheduledPostModel[]> => {
        const processedScheduledPosts = await this.processRecords({
            createOrUpdateRawValues: scheduledPosts,
            deleteRawValues: [],
            tableName: SCHEDULED_POST,
            fieldName: 'id',
            shouldUpdate: shouldUpdateScheduledPostRecord,
        });

        const preparedScheduledPosts = await this.prepareRecords({
            createRaws: processedScheduledPosts.createRaws,
            updateRaws: processedScheduledPosts.updateRaws,
            deleteRaws: processedScheduledPosts.deleteRaws,
            transformer: transformSchedulePostsRecord,
            tableName: SCHEDULED_POST,
        }) as ScheduledPostModel[];

        if (preparedScheduledPosts.length && !prepareRecordsOnly) {
            await this.batchRecords(preparedScheduledPosts, 'handleScheduledPosts');
        }

        return preparedScheduledPosts;
    };

    _deleteScheduledPostByIds = async (scheduledPostIds: string[], prepareRecordsOnly = false): Promise<ScheduledPostModel[]> => {
        const database: Database = this.database;
        const scheduledPostsToDelete = await database.get<ScheduledPostModel>(SCHEDULED_POST).query(Q.where('id', Q.oneOf(scheduledPostIds))).fetch();

        const preparedScheduledPosts = await this.prepareRecords({
            deleteRaws: scheduledPostsToDelete,
            transformer: transformSchedulePostsRecord,
            tableName: SCHEDULED_POST,
        }) as ScheduledPostModel[];

        if (preparedScheduledPosts.length && !prepareRecordsOnly) {
            await this.batchRecords(preparedScheduledPosts, '_deleteScheduledPostByIds');
        }

        return preparedScheduledPosts;
    };

    /**
     * handleDraft: Handler responsible for the Create/Update operations occurring the Draft table from the 'Server' schema
     * @param {HandleDraftArgs} draftsArgs
     * @param {RawDraft[]} draftsArgs.drafts
     * @param {boolean} draftsArgs.prepareRecordsOnly
     * @returns {Promise<DraftModel[]>}
     */
    handleDraft = async ({drafts, prepareRecordsOnly = true}: HandleDraftArgs): Promise<DraftModel[]> => {
        if (!drafts?.length) {
            logWarning(
                'An empty or undefined "drafts" array has been passed to the handleDraft method',
            );
            return [];
        }

        const createOrUpdateRawValues = getUniqueRawsBy({raws: drafts, key: 'channel_id'});

        return this.handleRecords({
            fieldName: 'channel_id',
            buildKeyRecordBy: buildDraftKey,
            transformer: transformDraftRecord,
            prepareRecordsOnly,
            createOrUpdateRawValues,
            tableName: DRAFT,
        }, 'handleDraft');
    };

    /**
     * Writes the attribute values taken out of fetched posts, in a write of their own rather than
     * in the caller's batch. The values are not stored on the post: they go in the PropertyValue
     * table, which the chips observe by post id.
     *
     * The caller may commit its batch long after handlePosts returns (after fetching authors, or
     * a whole chunk of channels later), and a websocket write to the same post can commit in
     * between. Writes run one at a time, and the websocket path marks the post touched before it
     * prepares its own write, so checking again inside this write is enough: a websocket write
     * either lands after this one, or is seen here and the post is skipped.
     *
     * Another group can hold values for the same post id, so the prune is scoped to ours, and
     * skipped (merge only) until the group id is known.
     *
     * A failure throws, like the rest of handlePosts, so the caller doesn't commit the posts (and
     * the channel's last fetched time) without their values: a value write doesn't move the post's
     * update_at, so a later since-fetch would not return the post again.
     */
    writePostPropertyValues = async (values: PropertyValue[], authoritativeTargets: Set<string>, touchedSince?: (postId: string, fieldId?: string) => boolean) => {
        await this.database.write(async (writer) => {
            const isFresh = (postId: string) => !touchedSince?.(postId);

            // A field cleared after the request started drops only that field's values; the
            // prune below then removes what is stored of it.
            const freshValues = values.filter((value) => !touchedSince?.(value.target_id, value.field_id));
            const groupId = await getAccessControlGroupId(this.database);
            const pruneTargets = groupId ? [...authoritativeTargets].filter(isFresh) : [];
            if (!freshValues.length && !pruneTargets.length) {
                return;
            }

            const models = await this.handlePropertyValues({
                values: freshValues,
                ...(pruneTargets.length ? {targetIds: pruneTargets, groupId} : {}),
                prepareRecordsOnly: true,
            });
            if (models.length) {
                await writer.batch(...models);
            }
        }, 'handlePosts property values');
    };

    /**
     * handlePosts: Handler responsible for the Create/Update operations occurring on the Post table from the 'Server' schema
     * @param {HandlePostsArgs} handlePosts
     * @param {string} handlePosts.actionType
     * @param {string[]} handlePosts.order
     * @param {RawPost[]} handlePosts.posts
     * @param {string | undefined} handlePosts.previousPostId
     * @param {boolean | undefined} handlePosts.prepareRecordsOnly
     * @param {boolean | undefined} handlePosts.skipPostsInChannel - store the posts without recording them in PostsInChannel
     * @param {number | undefined} handlePosts.redactionVerifiedEpoch - epoch the (ABAC-sanitized) response was requested under; omit for local or unsanitized posts
     * @param {Function | undefined} handlePosts.postValuesTouchedSince - whether a websocket event wrote a post's attribute values after the request that fetched it started; such a post takes no values from the response
     * @returns {Promise<HandlePostsResult>} the prepared models, and revokedFiles: files of posts reported as redacted; delete their bytes only after the batch commits
     */
    handlePosts = async ({actionType, order, posts, previousPostId = '', prepareRecordsOnly = false, skipPostsInChannel = false, redactionVerifiedEpoch, postValuesTouchedSince}: HandlePostsArgs): Promise<HandlePostsResult> => {
        const tableName = POST;

        // We rely on the posts array; if it is empty, we stop processing
        if (!posts?.length) {
            logWarning(
                'An empty or undefined "posts" array has been passed to the handlePosts method',
            );
            return {models: [], revokedFiles: []};
        }

        const emojis: CustomEmoji[] = [];
        const files: FileInfo[] = [];
        const permalinkEmbeds: PermalinkEmbedData[] = [];
        const postsReactions: ReactionsPerPost[] = [];
        const pendingPostsToDelete: Post[] = [];
        const postsInThread: Record<string, Post[]> = {};
        const receivedFilesSet = new Set<string>();
        const propertyValues: PropertyValue[] = [];
        const authoritativeValueTargets = new Set<string>();
        const supersededPostIds = await getSupersededPostIds(this.database, posts, redactionVerifiedEpoch);

        // Let's process the post data
        for (const post of posts) {
            // Find any pending posts that matches the ones received to mark for deletion
            if (post.pending_post_id && post.id !== post.pending_post_id) {
                pendingPostsToDelete.push({
                    ...post,
                    id: post.pending_post_id,
                });
            }

            if (post.root_id) {
                if (postsInThread[post.root_id]) {
                    postsInThread[post.root_id].push(post);
                } else {
                    postsInThread[post.root_id] = [post];
                }
            }

            // The comparator already refuses the row; its records must not be applied either, or a
            // stale allowed payload would restore the files a newer denial removed.
            const isSuperseded = supersededPostIds.has(post.id);

            // Process the metadata of each post
            if (post?.metadata && Object.keys(post?.metadata).length > 0) {
                // parsing into json since notifications are sending metadata as a string
                const data = safeParseJSON(post.metadata) as PostMetadata;

                // Extracts reaction from post's metadata
                if (data.reactions) {
                    if (!isSuperseded) {
                        postsReactions.push({post_id: post.id, reactions: data.reactions});
                    }
                    delete data.reactions;
                }

                // Extracts emojis from post's metadata
                if (data.emojis) {
                    if (!isSuperseded) {
                        emojis.push(...data.emojis);
                    }
                    delete data.emojis;
                }

                // Extracts files from post's metadata
                if (data.files) {
                    if (!isSuperseded) {
                        files.push(...data.files);
                    }
                    delete data.files;
                }

                if (data.embeds && !isSuperseded) {
                    for (const embed of data.embeds) {
                        if (embed.type === 'permalink' && embed.data) {
                            permalinkEmbeds.push(embed.data as PermalinkEmbedData);
                        }
                    }
                }

                // Extracts attribute values from post's metadata. A pending or failed post keeps
                // them there instead: retrying it sends its metadata back to the server.
                if (post.id !== post.pending_post_id) {
                    const touched = postValuesTouchedSince?.(post.id) ?? false;
                    if (touched) {
                        // The flag is as old as the values: keep the stored one, which the
                        // transformer does when the key is missing.
                        delete data.property_values_unavailable;
                    }

                    // A post received as deleted is removed with its values below; taking its
                    // values here would store them again after that.
                    if (!isSuperseded && !touched && post.delete_at === 0) {
                        if (data.property_values?.length) {
                            propertyValues.push(...data.property_values);
                        }

                        // Hydrated with no values has no property_values key, only the flag, and
                        // the post's stored values are then stale.
                        if (data.property_values_unavailable === false) {
                            authoritativeValueTargets.add(post.id);
                        }
                    }
                    delete data.property_values;
                }

                post.metadata = data;
            }

            if (redactionVerifiedEpoch !== undefined) {
                (post as PostWithRedactionEpoch).redaction_verified_epoch = redactionVerifiedEpoch;
            }

            if (!isSuperseded) {
                post.file_ids?.forEach((fileId) => receivedFilesSet.add(fileId));
            }
        }

        // After the loop: notification metadata only becomes an object once parsed above.
        if (redactionVerifiedEpoch === undefined) {
            await resetEpochForUnstampedRedactionChanges(this.database, posts);
        }

        // Get unique posts in case they are duplicated
        const uniquePosts = getUniqueRawsBy({
            raws: posts,
            key: 'id',
        }) as Post[];

        // Not added to receivedFilesSet: the deletion loop below only reads rows of posts in this batch,
        // and a linked post whose files come from an embed is never one of them.
        const batchPostIds = new Set(uniquePosts.map((p) => p.id));
        files.push(...await getTrustedPermalinkEmbedFiles(this.database, permalinkEmbeds, batchPostIds, redactionVerifiedEpoch));

        const deletedPostIds = uniquePosts.reduce((result, post) => {
            if (post.delete_at > 0) {
                result.add(post.id);
            }

            return result;
        }, new Set<string>());

        const database: Database = this.database;
        if (deletedPostIds.size) {
            const deletedIds = Array.from(deletedPostIds);

            // Looked up inside the write: a value refetch re-checks the post inside its own
            // write, and writes run one at a time, so its values are either found here or not
            // stored at all.
            await database.write(async () => {
                const [postsToDelete, valuesToDelete] = await Promise.all([
                    database.get<PostModel>(POST).query(Q.where('id', Q.oneOf(deletedIds))).fetch(),
                    database.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('target_type', 'post'), Q.where('target_id', Q.oneOf(deletedIds))).fetch(),
                ]);
                const promises = [...postsToDelete, ...valuesToDelete].map((m) => m.destroyPermanently());
                await Promise.all(promises);
            });
        }

        // Process the posts to get which ones need to be created and which updated
        const processedPosts = (await this.processRecords({
            createOrUpdateRawValues: uniquePosts.filter((p) => p.delete_at === 0),
            deleteRawValues: pendingPostsToDelete,
            tableName,
            fieldName: 'id',
            shouldUpdate: (e: PostModel, n: Post) => {
                if (supersededPostIds.has(e.id)) {
                    return false;
                }

                if (isNewerRedactionGeneration(e, n)) {
                    return true;
                }

                if (shouldUpdateForBoRPost(e, n)) {
                    return true;
                }

                // ABAC decisions never move update_at; an older payload must not roll back an edit.
                if (n.update_at >= e.updateAt && shouldUpdateForRedaction(e, n)) {
                    return true;
                }

                if (n.update_at >= e.updateAt && shouldUpdateForUnavailableValues(e, n)) {
                    return true;
                }

                return n.update_at > e.updateAt;
            },
        }));

        const preparedPosts = (await this.prepareRecords({
            createRaws: processedPosts.createRaws,
            updateRaws: processedPosts.updateRaws,
            deleteRaws: processedPosts.deleteRaws,
            transformer: transformPostRecord,
            tableName,
        })) as PostModel[];

        // Add the models to be batched here
        const batch: Model[] = [...preparedPosts];

        if (postsReactions.length) {
            // calls handler for Reactions
            const postReactions = (await this.handleReactions({postsReactions, prepareRecordsOnly: true})) as ReactionModel[];
            batch.push(...postReactions);
        }

        if (files.length) {
            // calls handler for Files
            const postFiles = await this.handleFiles({files, prepareRecordsOnly: true});
            batch.push(...postFiles);
        }

        // Reported as redacted, not merely absent from this payload, so the downloaded bytes go too.
        const redactedPostIds = new Set(uniquePosts.filter((p) => (p.metadata?.redacted_file_count ?? 0) > 0).map((p) => p.id));
        const revokedFiles: RevokedFile[] = [];

        const allFiles = await database.get<FileModel>(MM_TABLES.SERVER.FILE).query(Q.where('post_id', Q.oneOf(uniquePosts.map((p) => p.id)))).fetch();
        allFiles.forEach((f) => {
            if (!receivedFilesSet.has(f.id) && !supersededPostIds.has(f.postId)) {
                if (redactedPostIds.has(f.postId)) {
                    revokedFiles.push({id: f.id, name: f.name, extension: f.extension, mime_type: f.mimeType, localPath: f.localPath ?? undefined});
                }
                batch.push(f.prepareDestroyPermanently());
            }
        });

        if (propertyValues.length || authoritativeValueTargets.size) {
            await this.writePostPropertyValues(propertyValues, authoritativeValueTargets, postValuesTouchedSince);
        }

        if (emojis.length) {
            const postEmojis = await this.handleCustomEmojis({emojis, prepareRecordsOnly: true});
            batch.push(...postEmojis);
        }

        if (actionType !== ActionType.POSTS.RECEIVED_IN_THREAD && !skipPostsInChannel) {
            // link the newly received posts
            const linkedPosts = createPostsChain({order, posts, previousPostId});
            if (linkedPosts.length) {
                const postsInChannel = await this.handlePostsInChannel(linkedPosts, actionType as never, true);
                if (postsInChannel.length) {
                    batch.push(...postsInChannel);
                }
            }
        }

        if (Object.keys(postsInThread).length) {
            const postsInThreads = await this.handlePostsInThread(postsInThread, actionType as never, true);
            if (postsInThreads.length) {
                batch.push(...postsInThreads);
            }
        }

        if (batch.length && !prepareRecordsOnly) {
            await this.batchRecords(batch, 'handlePosts', true);
        }

        return {models: batch, revokedFiles};
    };

    /**
     * handlePostsInThread: Handler responsible for the Create/Update operations occurring on the PostsInThread table from the 'Server' schema
     * @param {Record<string, Post[]>} postsMap
     * @param {PostActionType} actionType
     * @param {boolean} prepareRecordsOnly
     * @returns {Promise<void>}
     */
    handlePostsInThread = async (postsMap: Record<string, Post[]>, actionType: PostActionType, prepareRecordsOnly = false): Promise<PostsInThreadModel[]> => {
        if (!postsMap || !Object.keys(postsMap).length) {
            logWarning(
                'An empty or undefined "postsMap" object has been passed to the handlePostsInThread method',
            );
            return [];
        }
        switch (actionType) {
            case ActionType.POSTS.RECEIVED_IN_CHANNEL:
            case ActionType.POSTS.RECEIVED_IN_THREAD:
            case ActionType.POSTS.RECEIVED_SINCE:
            case ActionType.POSTS.RECEIVED_AFTER:
            case ActionType.POSTS.RECEIVED_BEFORE:
            case ActionType.POSTS.RECEIVED_NEW:
                return this.handleReceivedPostsInThread(postsMap, prepareRecordsOnly) as Promise<PostsInThreadModel[]>;
        }

        return [];
    };

    /**
     * handlePostsInChannel: Handler responsible for the Create/Update operations occurring on the PostsInChannel table from the 'Server' schema
     * @param {Post[]} posts
     * @param {PostActionType} actionType
     * @param {boolean} prepareRecordsOnly
     * @returns {Promise<void>}
     */
    handlePostsInChannel = async (posts: Post[], actionType: PostActionType, prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        // At this point, the parameter 'posts' is already a chain of posts.  Now, we have to figure out how to plug it
        // into existing chains in the PostsInChannel table

        const permittedActions = Object.values(ActionType.POSTS);

        if (!posts.length || !permittedActions.includes(actionType)) {
            logWarning(
                'An empty or undefined "posts" array or an non-supported actionType has been passed to the handlePostsInChannel method',
            );
            return [];
        }

        switch (actionType) {
            case ActionType.POSTS.RECEIVED_IN_CHANNEL:
                return this.handleReceivedPostsInChannel(posts, prepareRecordsOnly) as Promise<PostsInChannelModel[]>;
            case ActionType.POSTS.RECEIVED_SINCE:
                return this.handleReceivedPostsInChannelSince(posts, prepareRecordsOnly) as Promise<PostsInChannelModel[]>;
            case ActionType.POSTS.RECEIVED_AFTER:
                return this.handleReceivedPostsInChannelAfter(posts, prepareRecordsOnly) as Promise<PostsInChannelModel[]>;
            case ActionType.POSTS.RECEIVED_BEFORE:
                return this.handleReceivedPostsInChannelBefore(posts, prepareRecordsOnly) as Promise<PostsInChannelModel[]>;
            case ActionType.POSTS.RECEIVED_NEW:
                return this.handleReceivedNewPostForChannel(posts, prepareRecordsOnly) as Promise<PostsInChannelModel[]>;
        }

        return [];
    };

    // ========================
    // POST IN CHANNEL
    // ========================

    _createPostsInChannelRecord = async (channelId: string, earliest: number, latest: number, prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        const models = await this.prepareRecords({
            tableName: POSTS_IN_CHANNEL,
            createRaws: [{record: undefined, raw: {channel_id: channelId, earliest, latest}}],
            transformer: transformPostsInChannelRecord,
        });

        if (!prepareRecordsOnly) {
            await this.batchRecords(models, '_createPostsInChannelRecord');
        }

        return models;
    };

    _mergePostInChannelChunks = async (newChunk: PostsInChannelModel, existingChunks: PostsInChannelModel[], prepareRecordsOnly = false) => {
        const result = await mergePostInChannelChunks(newChunk, existingChunks);
        if (result.length && !prepareRecordsOnly) {
            await this.batchRecords(result, '_mergePostInChannelChunks');
        }

        return result;
    };

    handleReceivedPostsInChannel = async (posts?: Post[], prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        if (!posts?.length) {
            logWarning(
                'An empty or undefined "posts" array has been passed to the handleReceivedPostsInChannel method',
            );
            return [];
        }

        // Deleted posts are dropped before persistence (see handlePosts), so they must not
        // define the PostsInChannel interval. Otherwise a deleted post newer than the existing
        // interval creates an empty, orphaned chunk that becomes postsInChannel[0] and hides the
        // entire channel (MM-66467). Build the interval only from posts that will actually exist.
        const validPosts = posts.filter((post) => post.delete_at === 0);
        if (!validPosts.length) {
            logDebug('handleReceivedPostsInChannel received only deleted posts; skipping interval creation');
            return [];
        }

        const {firstPost, lastPost} = getPostListEdges(validPosts);
        const channelId = firstPost.channel_id;
        const earliest = firstPost.create_at;
        const latest = lastPost.create_at;

        // Find the records in the PostsInChannel table that have a matching channel_id
        const chunks = (await this.database.get(POSTS_IN_CHANNEL).query(
            Q.where('channel_id', channelId),
            Q.sortBy('latest', Q.desc),
        ).fetch()) as PostsInChannelModel[];

        // chunk length 0; then it's a new chunk to be added to the PostsInChannel table
        if (!chunks.length) {
            return this._createPostsInChannelRecord(channelId, earliest, latest, prepareRecordsOnly);
        }

        let targetChunk: PostsInChannelModel|undefined;

        for (const chunk of chunks) {
            // find if we should plug the chain along an existing chunk
            if (
                (earliest >= chunk.earliest && earliest <= chunk.latest) ||
                (latest <= chunk.latest && latest >= chunk.earliest)
            ) {
                targetChunk = chunk;
                break;
            }
        }

        if (!targetChunk) {
            // Create a new chunk and merge them if needed
            const models = [];
            models.push(...await this._createPostsInChannelRecord(channelId, earliest, latest, prepareRecordsOnly));
            models.push(...await this._mergePostInChannelChunks(models[0], chunks, prepareRecordsOnly));
            return models;
        }

        // Check if the new chunk is contained by the existing chunk
        if (
            targetChunk.earliest <= earliest &&
            targetChunk.latest >= latest
        ) {
            return [];
        }

        const models = [];

        // If the chunk was found, Update the chunk and return
        models.push(targetChunk.prepareUpdate((record) => {
            record.earliest = Math.min(record.earliest, earliest);
            record.latest = Math.max(record.latest, latest);
        }));
        models.push(...await this._mergePostInChannelChunks(targetChunk, chunks, prepareRecordsOnly));

        if (!prepareRecordsOnly) {
            await this.batchRecords(models, 'handleReceivedPostsInChannel');
        }

        return models;
    };

    handleReceivedPostsInChannelSince = async (posts: Post[], prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        if (!posts?.length) {
            logWarning(
                'An empty or undefined "posts" array has been passed to the handleReceivedPostsInChannelSince method',
            );
            return [];
        }

        const {firstPost, lastPost} = getPostListEdges(posts);
        const channelId = firstPost.channel_id;
        const latest = lastPost.create_at;

        const chunks = (await this.database.get(POSTS_IN_CHANNEL).query(
            Q.where('channel_id', channelId),
            Q.sortBy('latest', Q.desc),
        ).fetch()) as PostsInChannelModel[];

        if (!chunks.length) {
            // Create a new chunk in case somehow the chunks got deleted for this channel
            const earliest = firstPost.create_at;
            return this._createPostsInChannelRecord(channelId, earliest, latest, prepareRecordsOnly);
        }

        const targetChunk = chunks[0];

        if (targetChunk.latest >= latest) {
            return [];
        }

        // We've got new posts that belong to this chunk
        const models = [targetChunk.prepareUpdate((record) => {
            record.latest = Math.max(record.latest, latest);
        })];

        if (!prepareRecordsOnly) {
            await this.batchRecords(models, 'handleReceivedPostsInChannelSince');
        }

        return models;
    };

    handleReceivedPostsInChannelBefore = async (posts: Post[], prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        if (!posts?.length) {
            logWarning(
                'An empty or undefined "posts" array has been passed to the handleReceivedPostsInChannelBefore method',
            );
            return [];
        }

        const {firstPost, lastPost} = getPostListEdges(posts);
        const channelId = firstPost.channel_id;
        const earliest = firstPost.create_at;

        // Find the records in the PostsInChannel table that have a matching channel_id
        const chunks = (await this.database.get(POSTS_IN_CHANNEL).query(
            Q.where('channel_id', channelId),
            Q.sortBy('latest', Q.desc),
        ).fetch()) as PostsInChannelModel[];

        if (!chunks.length) {
            // Create a new chunk in case somehow the chunks got deleted for this channel
            const latest = lastPost.create_at;
            return this._createPostsInChannelRecord(channelId, earliest, latest, prepareRecordsOnly);
        }

        const targetChunk = chunks[0];
        if (targetChunk.earliest <= earliest) {
            return [];
        }

        const models = [];

        // If the chunk was found, Update the chunk and return
        models.push(targetChunk.prepareUpdate((record) => {
            record.earliest = Math.min(record.earliest, earliest);
        }));

        models.push(...(await this._mergePostInChannelChunks(targetChunk, chunks, prepareRecordsOnly)));

        if (!prepareRecordsOnly) {
            await this.batchRecords(models, 'handleReceivedPostsInChannelBefore');
        }

        return models;
    };

    handleReceivedPostsInChannelAfter = async (posts: Post[], prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        throw new Error(`handleReceivedPostsInChannelAfter Not implemented yet. posts count${posts.length} prepareRecordsOnly=${prepareRecordsOnly}`);
    };

    handleReceivedNewPostForChannel = async (posts: Post[], prepareRecordsOnly = false): Promise<PostsInChannelModel[]> => {
        if (!posts?.length) {
            logWarning(
                'An empty or undefined "posts" array has been passed to the handleReceivedPostForChannel method',
            );
            return [];
        }

        const {firstPost, lastPost} = getPostListEdges(posts);
        const channelId = firstPost.channel_id;
        const earliest = firstPost.create_at;
        const latest = lastPost.create_at;

        // Find the records in the PostsInChannel table that have a matching channel_id
        const chunks = (await this.database.get(POSTS_IN_CHANNEL).query(
            Q.where('channel_id', channelId),
            Q.sortBy('latest', Q.desc),
        ).fetch()) as PostsInChannelModel[];

        // chunk length 0; then it's a new chunk to be added to the PostsInChannel table
        if (chunks.length === 0) {
            return this._createPostsInChannelRecord(channelId, earliest, latest, prepareRecordsOnly);
        }

        const targetChunk = chunks[0];
        if (targetChunk.latest >= latest) {
            return [];
        }

        // If the chunk was found, Update the chunk and return
        targetChunk.prepareUpdate((record) => {
            record.latest = Math.max(record.latest, latest);
        });

        if (!prepareRecordsOnly) {
            await this.batchRecords([targetChunk], 'handleReceivedNewPostForChannel');
        }
        return [targetChunk];
    };

    // ========================
    // POST IN THREAD
    // ========================

    handleReceivedPostsInThread = async (postsMap: Record<string, Post[]>, prepareRecordsOnly = false): Promise<PostsInThreadModel[]> => {
        if (!postsMap || !Object.keys(postsMap).length) {
            logWarning(
                'An empty or undefined "postsMap" object has been passed to the handleReceivedPostsInThread method',
            );
            return [];
        }

        const update: Array<RecordPair<PostsInThreadModel, PostsInThread>> = [];
        const create: PostsInThread[] = [];
        const ids = Object.keys(postsMap);
        for await (const rootId of ids) {
            const {firstPost, lastPost} = getPostListEdges(postsMap[rootId]);
            const chunks = (await this.database.get<PostsInThreadModel>(POSTS_IN_THREAD).query(
                Q.where('root_id', rootId),
                Q.sortBy('latest', Q.desc),
            ).fetch());

            if (chunks.length) {
                const chunk = chunks[0];
                const newValue = {
                    root_id: rootId,
                    earliest: Math.min(chunk.earliest, firstPost.create_at),
                    latest: Math.max(chunk.latest, lastPost.create_at),
                };
                update.push(getValidRecordsForUpdate({
                    tableName: POSTS_IN_THREAD,
                    newValue,
                    existingRecord: chunk,
                }));
            } else {
                // create chunk
                create.push({
                    root_id: rootId,
                    earliest: firstPost.create_at,
                    latest: lastPost.create_at,
                });
            }
        }

        const postInThreadRecords = await this.prepareRecords<PostsInThreadModel, PostsInThread>({
            createRaws: getRawRecordPairs(create),
            updateRaws: update,
            transformer: transformPostInThreadRecord,
            tableName: POSTS_IN_THREAD,
        });

        if (postInThreadRecords?.length && !prepareRecordsOnly) {
            await this.batchRecords(postInThreadRecords, 'handleReceivedPostsInThread');
        }

        return postInThreadRecords;
    };
};

export default PostHandler;
