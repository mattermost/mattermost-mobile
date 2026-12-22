// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {capitalize, getRandomId} from '@support/utils';
import {withTransportRetry} from '@support/utils/transport_retry';

import client from './client';
import {getResponseFromError} from './common';

// ****************************************************************
// Channels
// See https://api.mattermost.com/#tag/channels
//
// Exported API function should have the following:
// - documented using JSDoc
// - meaningful description
// - match the referenced API endpoints
// - parameter/s defined by `@param`
// - return value defined by `@return`
// ****************************************************************

/**
 * Add user to channel.
 * See https://api.mattermost.com/#operation/AddChannelMember
 * @param {string} baseUrl - the base server URL
 * @param {string} userId - The ID of user to add into the channel
 * @param {string} channelId - The channel ID
 * @return {Object} returns {member} on success or {error, status} on error
 */
export const apiAddUserToChannel = async (baseUrl: string, userId: string, channelId: string): Promise<any> => {
    try {
        const response = await client.post(
            `${baseUrl}/api/v4/channels/${channelId}/members`,
            {user_id: userId},
        );

        return {member: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Create a channel.
 * See https://api.mattermost.com/#operation/CreateChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} option.teamId - The team ID of the team to create the channel on
 * @param {string} option.type - 'O' (default) for a public channel, 'P' for a private channel
 * @param {string} option.prefix - prefix to name, display name, purpose, and header
 * @param {Object} option.channel - channel object to be created
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiCreateChannel = async (baseUrl: string, {teamId = null, type = 'O', prefix = 'channel', channel = null, propertyValues = undefined}: any = {}): Promise<any> => {
    // No retry loop here. Creating a channel is not idempotent, and apiInit's
    // retryTransient is the single retry owner for this call — a local loop on top of
    // it multiplied one stalled request into more than a whole beforeAll budget. The
    // empty-body check stays: a 200 with no id is a real failure, not a transport one.
    const channelData = channel || generateRandomChannel(teamId, type, prefix);

    // A create whose response is lost still leaves the channel on the server, and the caller
    // then reads `.channel` as undefined and dies on `.id` many lines later. Read the name back
    // before reporting a failure, rather than replaying a non-idempotent write. Only for
    // failures where the write may still have landed: a 4xx is the server rejecting it, so
    // that answer is final and is returned as-is.
    const recoverByName = async (failure: any) => {
        const status = failure?.status ?? 0;
        const mayHaveLanded = status === 0 || status >= 500;
        if (!mayHaveLanded || !teamId || !channelData?.name) {
            return failure;
        }

        const {channel: existing} = await apiGetChannelByName(baseUrl, teamId, channelData.name);
        return existing?.id ? {channel: existing} : failure;
    };

    try {
        const body = propertyValues === undefined ? channelData : {...channelData, property_values: propertyValues};
        const response = await client.post(`${baseUrl}/api/v4/channels`, body);
        if (response.data?.id) {
            return {channel: response.data};
        }
        return recoverByName({error: {message: 'empty channel in create response'}, status: response.status ?? 0});
    } catch (err) {
        return recoverByName(getResponseFromError(err));
    }
};

/**
 * Create a direct message channel.
 * See https://api.mattermost.com/#operation/CreateDirectChannel
 * @param {string} baseUrl - the base server URL
 * @param {Array} userIds - the two user IDs to be in the direct message
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiCreateDirectChannel = async (baseUrl: string, userIds: string[] = []): Promise<any> => {
    // Idempotent: the endpoint calls App.GetOrCreateDirectChannel, so replaying a request whose
    // response was lost returns the same channel rather than creating a second one. Worth
    // retrying because a lost response here surfaces far from its cause -- the caller reads
    // `.channel` as undefined and dies with "Cannot read properties of undefined" many lines
    // later, which reads like a UI defect (MM-T4929_3).
    return withTransportRetry(async () => {
        try {
            const response = await client.post(
                `${baseUrl}/api/v4/channels/direct`,
                userIds,
            );

            if (response.data?.id) {
                return {channel: response.data};
            }
            return {error: {message: 'empty channel in create direct response'}, status: response.status ?? 0};
        } catch (err) {
            return getResponseFromError(err);
        }
    }, {idempotent: true, label: 'apiCreateDirectChannel'});
};

/**
 * Create a group message channel.
 * See https://api.mattermost.com/#operation/CreateGroupChannel
 * @param {string} baseUrl - the base server URL
 * @param {Array} userIds - user IDs to be in the group message channel
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiCreateGroupChannel = async (baseUrl: string, userIds: string[] = []): Promise<any> => {
    // Idempotent for the same reason as the direct channel above: App.CreateGroupChannel
    // returns the existing channel on ChannelExistsError instead of failing.
    return withTransportRetry(async () => {
        try {
            const response = await client.post(
                `${baseUrl}/api/v4/channels/group`,
                userIds,
            );

            if (response.data?.id) {
                return {channel: response.data};
            }
            return {error: {message: 'empty channel in create group response'}, status: response.status ?? 0};
        } catch (err) {
            return getResponseFromError(err);
        }
    }, {idempotent: true, label: 'apiCreateGroupChannel'});
};

/**
 * Delete a channel.
 * See https://api.mattermost.com/#operation/DeleteChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The channel ID to be deleted
 * @return {Object} returns {deleted} on success or {error, status} on error
 */
export const apiDeleteChannel = async (baseUrl: string, channelId: string): Promise<any> => {
    try {
        const response = await client.delete(`${baseUrl}/api/v4/channels/${channelId}`);

        return {deleted: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Get a channel.
 * See https://api.mattermost.com/#operation/GetChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The channel ID
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiGetChannel = async (baseUrl: string, channelId: string): Promise<any> => {
    try {
        const response = await client.get(`${baseUrl}/api/v4/channels/${channelId}`);

        return {channel: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Get a channel by name.
 * See https://api.mattermost.com/#operation/GetChannelByName
 * @param {string} baseUrl - the base server URL
 * @param {string} teamId - team ID
 * @param {string} channelName - channel name
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiGetChannelByName = async (baseUrl: string, teamId: string, channelName: string): Promise<any> => {
    try {
        const response = await client.get(`${baseUrl}/api/v4/teams/${teamId}/channels/name/${channelName}`);

        return {channel: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Get a channel by name and team name.
 * See https://api.mattermost.com/#operation/GetChannelByNameForTeamName
 * @param {string} baseUrl - the base server URL
 * @param {string} teamName - team name
 * @param {string} channelName - channel name
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiGetChannelByNameAndTeamName = async (baseUrl: string, teamName: string, channelName: string): Promise<any> => {
    try {
        const response = await client.get(`${baseUrl}/api/v4/teams/name/${teamName}/channels/name/${channelName}`);

        return {channel: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Get channels for user.
 * See https://api.mattermost.com/#operation/GetChannelsForTeamForUser
 * @param {string} baseUrl - the base server URL
 * @param {string} userId - The user ID
 * @param {string} teamId - The team ID the user belongs to
 * @return {Object} returns {channels} on success or {error, status} on error
 */
export const apiGetChannelsForUser = async (baseUrl: string, userId: string, teamId: string): Promise<any> => {
    try {
        const response = await client.get(`${baseUrl}/api/v4/users/${userId}/teams/${teamId}/channels`);

        return {channels: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Get unread messages.
 * See https://api.mattermost.com/#operation/GetChannelUnread
 * @param {string} baseUrl - the base server URL
 * @param {string} userId - The user ID to perform view actions for
 * @param {string} channelId - The channel ID that is being viewed
 * @return {Object} returns response on success or {error, status} on error
 */
export const apiGetUnreadMessages = async (baseUrl: string, userId: string, channelId: string): Promise<any> => {
    try {
        return await client.get(`${baseUrl}/api/v4/users/${userId}/channels/${channelId}/unread`);
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Restore a channel.
 * See https://api.mattermost.com/#operation/RestoreChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The channel ID to be restored
 * @return {Object} returns {restored} on success or {error, status} on error
 */
export const apiRestoreChannel = async (baseUrl: string, channelId: string): Promise<any> => {
    try {
        const response = await client.post(`${baseUrl}/api/v4/channels/${channelId}/restore`);

        return {restored: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Convert a group message to a private channel.
 * See https://api.mattermost.com/#operation/ConvertGroupMessageToChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The group message channel ID
 * @param {string} teamId - The team the new channel belongs to
 * @param {string} displayName - The new channel's display name
 * @param {string} name - The new channel's name
 * @param {Array} [propertyValues] - optional required channel attribute values, sent only when non-empty
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiConvertGroupMessageToChannel = async (
    baseUrl: string,
    channelId: string,
    teamId: string,
    displayName: string,
    name: string,
    propertyValues?: Array<{field_id: string; value: unknown}>,
): Promise<any> => {
    try {
        const body = {
            channel_id: channelId,
            team_id: teamId,
            display_name: displayName,
            name,
            ...(propertyValues?.length ? {property_values: propertyValues} : {}),
        };
        const response = await client.post(`${baseUrl}/api/v4/channels/${channelId}/convert_to_channel?team-id=${teamId}`, body);

        return {channel: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Update a channel's privacy.
 * See https://api.mattermost.com/#operation/UpdateChannelPrivacy
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The channel ID
 * @param {string} privacy - 'O' for public, 'P' for private
 * @param {Array} propertyValues - optional required channel attribute values, sent only when non-empty
 * @return {Object} returns {channel} on success or {error, status} on error
 */
export const apiUpdateChannelPrivacy = async (
    baseUrl: string,
    channelId: string,
    privacy: 'O' | 'P',
    propertyValues?: Array<{field_id: string; value: unknown}>,
): Promise<any> => {
    try {
        const body = propertyValues?.length ? {privacy, property_values: propertyValues} : {privacy};
        const response = await client.put(`${baseUrl}/api/v4/channels/${channelId}/privacy`, body);

        return {channel: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Remove user from channel.
 * See https://api.mattermost.com/#operation/RemoveUserFromChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The channel ID
 * @param {string} userId - The user ID to be removed from channel
 * @return {Object} returns {status} on success or {error, status} on error
 */
export const apiRemoveUserFromChannel = async (baseUrl: string, channelId: string, userId: string): Promise<any> => {
    try {
        const response = await client.delete(
            `${baseUrl}/api/v4/channels/${channelId}/members/${userId}`,
        );

        return {status: response.status};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * View channel.
 * See https://api.mattermost.com/#operation/ViewChannel
 * @param {string} baseUrl - the base server URL
 * @param {string} userId - The user ID to perform view actions for
 * @param {string} channelId - The channel ID that is being viewed
 * @return {Object} returns {viewed} on success or {error, status} on error
 */
export const apiViewChannel = async (baseUrl: string, userId: string, channelId: string): Promise<any> => {
    try {
        const response = await client.post(
            `${baseUrl}/api/v4/channels/members/${userId}/view`,
            {channel_id: channelId},
        );

        return {viewed: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Update a channel member's scheme roles (promote to or demote from channel admin).
 * See https://api.mattermost.com/#operation/UpdateChannelMemberSchemeRoles
 * @param {string} baseUrl - the base server URL
 * @param {string} userId - The user ID
 * @param {string} channelId - The channel ID
 * @param {boolean} schemeAdmin - true to grant channel admin; false to revoke
 * @return {Object} returns {} on success or {error, status} on error
 */
export const apiUpdateChannelMemberSchemeRoles = async (baseUrl: string, userId: string, channelId: string, schemeAdmin: boolean): Promise<any> => {
    try {
        await client.put(
            `${baseUrl}/api/v4/channels/${channelId}/members/${userId}/schemeRoles`,
            {scheme_admin: schemeAdmin, scheme_user: true},
        );
        return {};
    } catch (err) {
        return getResponseFromError(err);
    }
};

/**
 * Share channel with a remote (connected workspace).
 * POST /api/v4/remotecluster/{remoteId}/channels/{channelId}/invite
 * @param {string} baseUrl - the base server URL
 * @param {string} channelId - The channel ID to share with the remote
 * @param {string} remoteId - The remote cluster ID (connected workspace)
 * @return {Object} returns {} on success or {error, status} on error
 */
export const apiShareChannelWithRemote = async (
    baseUrl: string,
    channelId: string,
    remoteId: string,
): Promise<{error?: {message: string}; status?: number}> => {
    try {
        await client.post(
            `${baseUrl}/api/v4/remotecluster/${encodeURIComponent(remoteId)}/channels/${channelId}/invite`,
        );
        return {};
    } catch (err) {
        return getResponseFromError(err);
    }
};

export const generateRandomChannel = (teamId: string, type: string, prefix: string) => {
    const randomId = getRandomId();

    return {
        team_id: teamId,
        name: `${prefix}-${randomId}`,
        display_name: `${capitalize(prefix)} ${randomId}`,
        type,
        purpose: `Channel purpose: ${prefix} ${randomId}`,
        header: `Channel header: ${prefix} ${randomId}`,
    };
};

export const Channel = {
    apiAddUserToChannel,
    apiConvertGroupMessageToChannel,
    apiCreateChannel,
    apiCreateDirectChannel,
    apiCreateGroupChannel,
    apiDeleteChannel,
    apiGetChannel,
    apiGetChannelByName,
    apiGetChannelsForUser,
    apiGetUnreadMessages,
    apiRestoreChannel,
    apiRemoveUserFromChannel,
    apiShareChannelWithRemote,
    apiUpdateChannelMemberSchemeRoles,
    apiUpdateChannelPrivacy,
    apiViewChannel,
    generateRandomChannel,
};

export default Channel;
