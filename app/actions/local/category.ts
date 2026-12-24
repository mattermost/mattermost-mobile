// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {CHANNELS_CATEGORY, DMS_CATEGORY} from '@constants/categories';
import DatabaseManager from '@database/manager';
import {prepareCategoryChannels, queryCategoriesByTeamIds, getCategoryById, prepareCategoriesAndCategoriesChannels, queryCategoryChannelsByChannelId, getManagedCategoryForChannel, getManagedCategoryChannelById} from '@queries/servers/categories';
import {getConfigValue, getCurrentUserId} from '@queries/servers/system';
import {queryMyTeams} from '@queries/servers/team';
import {isDMorGM} from '@utils/channel';
import {getFullErrorMessage} from '@utils/errors';
import {logDebug, logError} from '@utils/log';

import type {Database, Model} from '@nozbe/watermelondb';
import type ChannelModel from '@typings/database/models/servers/channel';

export const deleteCategory = async (serverUrl: string, categoryId: string) => {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const category = await getCategoryById(database, categoryId);

        if (category) {
            await database.write(async () => {
                await category.destroyPermanently();
            });
        }

        return {category};
    } catch (error) {
        logError('FAILED TO DELETE CATEGORY', categoryId);
        return {error};
    }
};

export async function storeCategories(serverUrl: string, categories: CategoryWithChannels[], prune = false, prepareRecordsOnly = false) {
    try {
        const {operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const models = await prepareCategoriesAndCategoriesChannels(operator, categories, prune);

        if (prepareRecordsOnly) {
            return {models};
        }

        if (models.length > 0) {
            await operator.batchRecords(models, 'storeCategories');
        }

        return {models};
    } catch (error) {
        logError('FAILED TO STORE CATEGORIES', error);
        return {error};
    }
}

export const toggleCollapseCategory = async (serverUrl: string, categoryId: string) => {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const category = await getCategoryById(database, categoryId);

        if (category) {
            await database.write(async () => {
                await category.update(() => {
                    category.collapsed = !category.collapsed;
                });
            });
        }

        return {category};
    } catch (error) {
        logError('FAILED TO COLLAPSE CATEGORY', categoryId, error);
        return {error};
    }
};

// Every team's Direct Messages category, but the skipped teams', with the given conversations first.
async function getDirectCategoriesWithChannels(database: Database, channelIds: string[], skipTeamIds?: Set<string>) {
    const allTeamIds = await queryMyTeams(database).fetchIds();
    const teamIds = skipTeamIds?.size ? allTeamIds.filter((id) => !skipTeamIds.has(id)) : allTeamIds;
    const categories = await queryCategoriesByTeamIds(database, teamIds).fetch();
    const categoriesWithChannels: CategoryWithChannels[] = [];
    for await (const cc of categories.filter((c) => c.type === DMS_CATEGORY)) {
        const cwc = await cc.toCategoryWithChannels();
        cwc.channel_ids.unshift(...channelIds);
        categoriesWithChannels.push(cwc);
    }
    return categoriesWithChannels;
}

/**
 * Puts direct and group messages back in every team's Direct Messages category, without a request.
 * Teams whose categories the caller stores from the server are skipped (skipTeamIds), so each link is
 * prepared once.
 */
export async function addDirectChannelsToDefaultCategories(serverUrl: string, channelIds: string[], prepareRecordsOnly = false, skipTeamIds?: Set<string>) {
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const models = await prepareCategoryChannels(operator, await getDirectCategoriesWithChannels(database, channelIds, skipTeamIds));
        if (models.length && !prepareRecordsOnly) {
            await operator.batchRecords(models, 'addDirectChannelsToDefaultCategories');
        }
        return {models};
    } catch (error) {
        logError('error on addDirectChannelsToDefaultCategories', getFullErrorMessage(error));
        return {error};
    }
}

export async function addChannelToDefaultCategory(serverUrl: string, channel: Channel | ChannelModel, prepareRecordsOnly = false) {
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const teamId = 'teamId' in channel ? channel.teamId : channel.team_id;
        const userId = await getCurrentUserId(database);

        if (!userId) {
            return {error: 'no current user id'};
        }

        const categoriesWithChannels: CategoryWithChannels[] = [];

        if (isDMorGM(channel)) {
            categoriesWithChannels.push(...await getDirectCategoriesWithChannels(database, [channel.id]));
        } else {
            const cwc = await prepareAddNonGMDMChannelToDefaultCategory(database, teamId, channel.id);
            if (cwc) {
                categoriesWithChannels.push(cwc);
            }
        }

        const models = await prepareCategoryChannels(operator, categoriesWithChannels);

        if (models.length && !prepareRecordsOnly) {
            await operator.batchRecords(models, 'addChannelToDefaultCategory');
        }

        return {models};
    } catch (error) {
        logError('Failed to add channel to default category', error);
        return {error};
    }
}

export async function removeChannelFromManagedCategoryIfNeeded(serverUrl: string, teamId: string, channelId: string) {
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const managedEnabled = await getConfigValue(database, 'EnableManagedChannelCategories');
        if (managedEnabled !== 'true') {
            return;
        }

        const category = await getManagedCategoryForChannel(database, teamId, channelId);
        if (!category) {
            return;
        }

        const models: Model[] = [];

        const cc = await getManagedCategoryChannelById(database, teamId, channelId);
        if (cc) {
            models.push(cc.prepareDestroyPermanently());
        }

        const cwc = await category.toCategoryWithChannels();
        if (cwc.channel_ids.filter((id) => id !== channelId).length === 0) {
            models.push(category.prepareDestroyPermanently());
        }

        if (models.length) {
            await operator.batchRecords(models, 'removeChannelFromManagedCategory');
        }
    } catch (error) {
        logDebug('[removeChannelFromManagedCategoryIfNeeded]', getFullErrorMessage(error));
    }
}

async function prepareAddNonGMDMChannelToDefaultCategory(database: Database, teamId: string, channelId: string): Promise<CategoryWithChannels | undefined> {
    const categories = await queryCategoriesByTeamIds(database, [teamId]).fetch();
    const channelCategory = categories.find((category) => category.type === CHANNELS_CATEGORY);
    if (channelCategory) {
        const cwc = await channelCategory.toCategoryWithChannels();
        if (cwc.channel_ids.indexOf(channelId) < 0) {
            cwc.channel_ids.unshift(channelId);
            return cwc;
        }
    }

    return undefined;
}

export async function handleConvertedGMCategories(serverUrl: string, channelId: string, targetTeamID: string, prepareRecordsOnly = false) {
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const categoryChannels = await queryCategoryChannelsByChannelId(database, channelId).fetch();

        const categories = await queryCategoriesByTeamIds(database, [targetTeamID]).fetch();
        const channelCategory = categories.find((category) => category.type === CHANNELS_CATEGORY);

        if (!channelCategory) {
            const error = 'Failed to find default category when handling category of converted GM';
            logError(error);
            return {error};
        }

        const models: Model[] = [];

        categoryChannels.forEach((categoryChannel) => {
            if (categoryChannel.categoryId !== channelCategory.id) {
                models.push(categoryChannel.prepareDestroyPermanently());
            }
        });

        const cwc = await prepareAddNonGMDMChannelToDefaultCategory(database, targetTeamID, channelId);
        if (cwc) {
            const model = await prepareCategoryChannels(operator, [cwc]);
            models.push(...model);
        } else {
            logDebug('handleConvertedGMCategories: could not find channel category of target team');
        }

        if (models.length > 0 && !prepareRecordsOnly) {
            await operator.batchRecords(models, 'putGMInCorrectCategory');
        }

        return {models};
    } catch (error) {
        logError('Failed to handle category update for GM converted to channel', error);
        return {error};
    }
}
