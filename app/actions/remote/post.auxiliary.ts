// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {chunk} from 'lodash';

import {batchRecordsAndDeleteRevokedFiles, prepareModelsForChannelPosts} from '@actions/local/post';
import {ActionType} from '@constants';
import {removeDuplicatesModels} from '@helpers/database';
import {getFullErrorMessage} from '@utils/errors';
import {logError} from '@utils/log';

import {fetchPostAuthors, fetchPostsForChannel} from './post';

import type {Model} from '@nozbe/watermelondb';
import type {RevokedFile} from '@typings/database/database';

/**
 * processChannelPostsByTeam is to fetch posts for each channel in a team, and prepare the models for the posts.
 * Then once all the models are prepared, write them into the database all at once.
 * Writing posts channel by channel is time consuming, and has caused the UI to lock up significantly.
 * @param serverUrl string the server URL
 * @param channelIds string[]
 * @param skipAuthors boolean
 * @param groupLabel string
 * @param isCRTEnabled boolean
 */
export async function processChannelPostsByTeam(
    serverUrl: string,
    channelIds: string[],
    skipAuthors = false,
    groupLabel?: RequestGroupLabel,
    isCRTEnabled = false,
): Promise<void> {
    const prepareModelsPromises: Array<Promise<{models: Model[]; revokedFiles: RevokedFile[]}>> = [];
    const allPosts: Post[] = [];

    const chunks = chunk(channelIds, 10);
    for await (const channelIdsChunk of chunks) {
        const channelPromises = channelIdsChunk.map((channelId) =>

            // hard-coding true for skipAuthors because we want to fetch authors
            // and upsert later to avoid unique constraint errors
            fetchPostsForChannel(serverUrl, channelId, true, true, groupLabel),
        );
        const chunkResults = await Promise.allSettled(channelPromises);

        for (const [i, result] of chunkResults.entries()) {
            if (result.status === 'fulfilled') {
                const {posts, order, previousPostId, authors, actionType, redactionVerifiedEpoch, valuesRequestedAt} = result.value;

                // Each channel carries its own epoch; the combined batch below cannot hold one for all.
                if (posts?.length) {
                    const channelId = channelIdsChunk[i];
                    allPosts.push(...posts);
                    prepareModelsPromises.push(
                        prepareModelsForChannelPosts(
                            serverUrl,
                            channelId,
                            posts,

                            // Use the action type fetchPostsForChannel resolved (RECEIVED_SINCE for a
                            // since-fetch, RECEIVED_IN_CHANNEL for an initial page). A since-fetch is a
                            // contiguous continuation of the existing chunk, so it must EXTEND it rather
                            // than create a disjoint interval — otherwise posts newer than the chunk
                            // create an orphaned interval that can hide the channel (MM-66467).
                            actionType ?? ActionType.POSTS.RECEIVED_IN_CHANNEL,
                            order || [],
                            previousPostId || '',
                            authors || [],
                            isCRTEnabled,
                            redactionVerifiedEpoch,
                            valuesRequestedAt,
                        ),
                    );
                }
            }
        }
    }

    if (prepareModelsPromises.length) {
        const prepared = await Promise.all(prepareModelsPromises);
        const models = prepared.flatMap((p) => p.models);
        const revokedFiles = prepared.flatMap((p) => p.revokedFiles);
        try {
            await batchRecordsAndDeleteRevokedFiles(serverUrl, removeDuplicatesModels(models), revokedFiles, 'processTeamChannels');
        } catch (error) {
            logError('error on processChannelPostsByTeam', getFullErrorMessage(error));
        }
    }
    if (!skipAuthors && allPosts.length) {
        await fetchPostAuthors(serverUrl, allPosts, false, groupLabel);
    }
}
