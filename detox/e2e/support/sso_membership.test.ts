// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {addUserToTeamAndChannel, type MembershipApi} from './sso_membership';

const makeApi = (results: {team?: object; channel?: object} = {}) => {
    const calls: string[] = [];
    const api: MembershipApi = {
        addUserToTeam: async (userId, teamId) => {
            calls.push(`team:${userId}:${teamId}`);
            return results.team;
        },
        addUserToChannel: async (userId, channelId) => {
            calls.push(`channel:${userId}:${channelId}`);
            return results.channel;
        },
    };

    return {api, calls};
};

describe('addUserToTeamAndChannel', () => {
    it('should add the user to the team and then to the channel', async () => {
        const {api, calls} = makeApi();
        await addUserToTeamAndChannel(api, {userId: 'u1', teamId: 't1', channelId: 'c1'});
        assert.deepEqual(calls, ['team:u1:t1', 'channel:u1:c1']);
    });

    it('should only add the user to the team when no channel is given', async () => {
        const {api, calls} = makeApi();
        await addUserToTeamAndChannel(api, {userId: 'u1', teamId: 't1'});
        assert.deepEqual(calls, ['team:u1:t1']);
    });

    it('should stop at a failed team step and name it', async () => {
        const {api, calls} = makeApi({team: {error: {message: 'no permission'}}});
        await assert.rejects(
            addUserToTeamAndChannel(api, {userId: 'u1', teamId: 't1', channelId: 'c1'}),
            /adding the user to the team failed: no permission/,
        );
        assert.deepEqual(calls, ['team:u1:t1']);
    });

    it('should name a failed channel step', async () => {
        const {api} = makeApi({channel: {error: {id: 'api.channel.add_user.to.channel.failed'}}});
        await assert.rejects(
            addUserToTeamAndChannel(api, {userId: 'u1', teamId: 't1', channelId: 'c1'}),
            /adding the user to the channel failed: api.channel.add_user.to.channel.failed/,
        );
    });
});
