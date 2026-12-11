// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import MattermostShare, {type SharedItem} from '@mattermost/rnshare';
import {fireEventAsync, render, screen} from '@testing-library/react-native';
import React from 'react';

import {Preferences} from '@constants';
import {MM_TABLES} from '@constants/database';
import DatabaseManager from '@database/manager';
import {getServerCredentials} from '@init/credentials';
import {queryMyRecentChannels} from '@queries/servers/channel';
import {setShareExtensionState} from '@share/state';

import PostButton from './post_button';

import type {Database} from '@nozbe/watermelondb';
import type ChannelModel from '@typings/database/models/servers/channel';
import type MyChannelModel from '@typings/database/models/servers/my_channel';

jest.mock('@mattermost/rnshare', () => ({close: jest.fn()}));
jest.mock('@init/credentials');

const serverUrl = 'https://share.example.com';
const otherServerUrl = 'https://other.example.com';
const channelId = 'destination';
const userId = 'user';
const credentials = {serverUrl, userId, token: 'token'};
const attachment: SharedItem = {isString: false, value: 'file:///image.png', type: 'image/png', extension: 'png'};

async function seedChannel(database: Database, id: string, lastViewedAt: number) {
    return database.write(async () => {
        await database.get<ChannelModel>(MM_TABLES.SERVER.CHANNEL).create((channel) => {
            channel._raw.id = id;
        });
        return database.get<MyChannelModel>(MM_TABLES.SERVER.MY_CHANNEL).create((member) => {
            member._raw.id = id;
            member.lastViewedAt = lastViewedAt;
            member.viewedAt = 1;
            member.isUnread = true;
            member.manuallyUnread = true;
            member.messageCount = 8;
            member.mentionsCount = 3;
            member.urgentMentionCount = 2;
        });
    });
}

async function pressPost(message: string, files: SharedItem[]) {
    setShareExtensionState({serverUrl, userId, channelId, message, files});
    render(<PostButton theme={Preferences.THEMES.denim}/>);
    await fireEventAsync.press(screen.getByTestId('share_extension.post.button'));
}

describe('share extension post handoff', () => {
    let database: Database;
    beforeEach(async () => {
        await DatabaseManager.init([serverUrl, otherServerUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
        jest.mocked(getServerCredentials).mockResolvedValue(credentials);
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
        await DatabaseManager.destroyServerDatabase(otherServerUrl);
    });

    it.each([
        {kind: 'text', message: 'A message', files: []},
        {kind: 'attachment', message: '', files: [attachment]},
    ])('should promote only the $kind share destination without marking it read', async ({message, files}) => {
        const member = await seedChannel(database, channelId, 10);
        const previous = await seedChannel(database, 'previous', 20);
        const other = await seedChannel(DatabaseManager.getServerDatabaseAndOperator(otherServerUrl).database, channelId, 30);
        expect(await queryMyRecentChannels(database, 1).fetchIds()).toEqual([previous.id]);
        jest.mocked(MattermostShare.close).mockImplementationOnce(() => {
            expect(member.lastViewedAt).toBeGreaterThan(previous.lastViewedAt);
        });

        await pressPost(message, files);

        expect(MattermostShare.close).toHaveBeenCalledTimes(1);
        expect(MattermostShare.close).toHaveBeenCalledWith({...credentials, channelId, message, files});
        expect(await queryMyRecentChannels(database, 1).fetchIds()).toEqual([channelId]);
        expect(member).toMatchObject({viewedAt: 1, isUnread: true, manuallyUnread: true, messageCount: 8, mentionsCount: 3, urgentMentionCount: 2});
        expect(previous.lastViewedAt).toBe(20);
        expect(other.lastViewedAt).toBe(30);
    });

    it('should leave Recent unchanged if there are no credentials for the handoff', async () => {
        const member = await seedChannel(database, channelId, 10);
        jest.mocked(getServerCredentials).mockResolvedValue(null);

        await pressPost('A message', []);

        expect(MattermostShare.close).not.toHaveBeenCalled();
        expect(member.lastViewedAt).toBe(10);
    });

    it('should hand off without rewriting a newer channel view', async () => {
        const member = await seedChannel(database, channelId, Date.now() + 60_000);
        const update = jest.spyOn(member, 'update');

        await pressPost('A message', []);

        expect(update).not.toHaveBeenCalled();
        expect(MattermostShare.close).toHaveBeenCalledTimes(1);
    });

    it('should still hand off the share if updating Recent fails', async () => {
        jest.spyOn(database, 'write').mockRejectedValueOnce(new Error('database unavailable'));

        await pressPost('A message', []);

        expect(MattermostShare.close).toHaveBeenCalledTimes(1);
        expect(MattermostShare.close).toHaveBeenCalledWith({...credentials, channelId, message: 'A message', files: []});
    });
});
