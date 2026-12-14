// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

type ApiResult = {error?: {message?: string; id?: string}; status?: number} | undefined;

export type MembershipApi = {
    addUserToTeam: (userId: string, teamId: string) => Promise<ApiResult>;
    addUserToChannel: (userId: string, channelId: string) => Promise<ApiResult>;
};

const failure = (what: string, result: ApiResult): string => `${what}: ${result?.error?.message ?? result?.error?.id ?? 'unknown error'}`;

/**
 * Makes a user a member of a team and, when given, of one channel of it, in that order, as the specs do for a
 * user an SSO login has just created, which has no team. The server_api helpers return {error} instead of
 * throwing, so this turns an error into one, and the spec stops at the step that failed.
 * @param api - how to add the user to a team and to a channel
 * @param membership - the user, the team and optionally the channel
 */
export const addUserToTeamAndChannel = async (
    api: MembershipApi,
    {userId, teamId, channelId}: {userId: string; teamId: string; channelId?: string},
): Promise<void> => {
    const teamResult = await api.addUserToTeam(userId, teamId);
    if (teamResult?.error) {
        throw new Error(failure('adding the user to the team failed', teamResult));
    }
    if (!channelId) {
        return;
    }
    const channelResult = await api.addUserToChannel(userId, channelId);
    if (channelResult?.error) {
        throw new Error(failure('adding the user to the channel failed', channelResult));
    }
};
