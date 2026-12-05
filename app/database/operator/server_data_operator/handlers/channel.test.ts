// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {updateMyChannelLastFetchedAt} from '@actions/local/channel';
import {MM_TABLES, SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import {
    buildChannelMembershipKey,
    buildMyChannelKey,
} from '@database/operator/server_data_operator/comparators';
import {
    transformChannelInfoRecord,
    transformChannelMembershipRecord,
    transformChannelRecord,
    transformMyChannelRecord,
    transformMyChannelSettingsRecord,
} from '@database/operator/server_data_operator/transformers/channel';

import type ServerDataOperator from '..';
import type MyChannelModel from '@typings/database/models/servers/my_channel';

const {MY_CHANNEL} = MM_TABLES.SERVER;

describe('*** Operator: Channel Handlers tests ***', () => {
    let operator: ServerDataOperator;
    const serverUrl = 'baseHandler.test.com';
    beforeAll(async () => {
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
    });

    it('=> HandleChannel: should write to the CHANNEL table', async () => {
        expect.assertions(2);

        const spyOnHandleRecords = jest.spyOn(operator, 'handleRecords');
        const channels: Channel[] = [
            {
                create_at: 1600185541285,
                creator_id: '',
                delete_at: 0,
                display_name: '',
                extra_update_at: 0,
                group_constrained: null,
                header: '(https://mattermost',
                id: 'kjlw9j1ttnxwig7tnqgebg7dtipno',
                last_post_at: 1617311494451,
                name: 'gh781zkzkhh357b4bejephjz5u8daw__9ciscaqbrpd6d8s68k76xb9bte',
                purpose: '',
                scheme_id: null,
                shared: false,
                team_id: '',
                total_msg_count: 585,
                type: 'D',
                update_at: 1604401077256,
            },
        ];

        await operator.handleChannel({
            channels,
            prepareRecordsOnly: false,
        });

        expect(spyOnHandleRecords).toHaveBeenCalledTimes(1);
        expect(spyOnHandleRecords).toHaveBeenCalledWith({
            fieldName: 'id',
            createOrUpdateRawValues: channels,
            tableName: 'Channel',
            prepareRecordsOnly: false,
            transformer: transformChannelRecord,
        }, 'handleChannel');
    });

    it('=> HandleChannel: should include existing channel in updates when only shared differs', async () => {
        const channelId = 'ch1';
        const baseChannel: Channel = {
            create_at: 1600185541285,
            creator_id: '',
            delete_at: 0,
            display_name: 'Channel',
            extra_update_at: 0,
            group_constrained: null,
            header: '',
            id: channelId,
            last_post_at: 1617311494451,
            name: 'channel-name',
            purpose: '',
            scheme_id: null,
            shared: false,
            team_id: 'team1',
            total_msg_count: 0,
            type: 'O',
            update_at: 100,
        };

        await operator.handleChannel({
            channels: [baseChannel],
            prepareRecordsOnly: false,
        });

        const spyOnHandleRecords = jest.spyOn(operator, 'handleRecords');
        spyOnHandleRecords.mockClear();

        const updatedChannel: Channel = {...baseChannel, shared: true};

        await operator.handleChannel({
            channels: [updatedChannel],
            prepareRecordsOnly: false,
        });

        expect(spyOnHandleRecords).toHaveBeenCalledTimes(1);
        const call = spyOnHandleRecords.mock.calls[0][0];
        expect(call.createOrUpdateRawValues).toHaveLength(1);
        expect(call.createOrUpdateRawValues[0].id).toBe(channelId);
        expect(call.createOrUpdateRawValues[0].shared).toBe(true);
    });

    it('=> HandleMyChannelSettings: should write to the MY_CHANNEL_SETTINGS table', async () => {
        expect.assertions(2);

        const spyOnHandleRecords = jest.spyOn(operator, 'handleRecords');
        const settings: ChannelMembership[] = [
            {
                id: 'c',
                user_id: 'me',
                channel_id: 'c',
                roles: '',
                msg_count: 0,
                mention_count: 0,
                last_viewed_at: 0,
                last_update_at: 0,
                notify_props: {
                    desktop: 'default',
                    email: 'default',
                    mark_unread: 'mention',
                    push: 'mention',
                    ignore_channel_mentions: 'default',
                },
            },
        ];

        await operator.handleMyChannelSettings({
            settings,
            prepareRecordsOnly: false,
        });

        expect(spyOnHandleRecords).toHaveBeenCalledTimes(1);
        expect(spyOnHandleRecords).toHaveBeenCalledWith({
            fieldName: 'id',
            createOrUpdateRawValues: settings,
            tableName: 'MyChannelSettings',
            prepareRecordsOnly: false,
            buildKeyRecordBy: buildMyChannelKey,
            transformer: transformMyChannelSettingsRecord,
        }, 'handleMyChannelSettings');
    });

    it('=> HandleChannelInfo: should write to the CHANNEL_INFO table', async () => {
        expect.assertions(2);

        const spyOnHandleRecords = jest.spyOn(operator, 'handleRecords');
        const channelInfos = [
            {
                id: 'c',
                guest_count: 10,
                header: 'channel info header',
                member_count: 10,
                pinned_post_count: 3,
                purpose: 'sample channel ',
            },
        ];

        await operator.handleChannelInfo({
            channelInfos,
            prepareRecordsOnly: false,
        });

        expect(spyOnHandleRecords).toHaveBeenCalledTimes(1);

        expect(spyOnHandleRecords).toHaveBeenCalledWith({
            fieldName: 'id',
            createOrUpdateRawValues: channelInfos,
            tableName: 'ChannelInfo',
            prepareRecordsOnly: false,
            transformer: transformChannelInfoRecord,
        }, 'handleChannelInfo');
    });

    it('=> HandleMyChannel: should write to the MY_CHANNEL table', async () => {
        expect.assertions(2);

        const spyOnHandleRecords = jest.spyOn(operator, 'handleRecords');
        const channels: Channel[] = [{
            id: 'c',
            name: 'channel',
            display_name: 'Channel',
            type: 'O',
            create_at: 1,
            update_at: 1,
            delete_at: 0,
            team_id: '123',
            header: '',
            purpose: '',
            last_post_at: 2,
            creator_id: 'me',
            total_msg_count: 20,
            extra_update_at: 0,
            shared: false,
            scheme_id: null,
            group_constrained: false,
        }];
        const myChannels: ChannelMembership[] = [
            {
                id: 'c',
                user_id: 'me',
                channel_id: 'c',
                last_post_at: 1617311494451,
                last_viewed_at: 1617311494451,
                last_update_at: 1617311494451,
                mention_count: 3,
                msg_count: 10,
                roles: 'guest',
                notify_props: {
                    desktop: 'default',
                    email: 'default',
                    mark_unread: 'mention',
                    push: 'mention',
                    ignore_channel_mentions: 'default',
                },
            },
        ];

        await operator.handleMyChannel({
            channels,
            myChannels,
            prepareRecordsOnly: true,
        });

        expect(spyOnHandleRecords).toHaveBeenCalledTimes(1);
        expect(spyOnHandleRecords).toHaveBeenCalledWith({
            fieldName: 'id',
            createOrUpdateRawValues: myChannels,
            tableName: 'MyChannel',
            prepareRecordsOnly: true,
            buildKeyRecordBy: buildMyChannelKey,
            transformer: transformMyChannelRecord,
        }, 'handleMyChannel');
    });

    it('=> HandleMyChannel: should keep the previous lastFetchedAt for MY_CHANNEL', async () => {
        const channels: Channel[] = [{
            id: 'c',
            name: 'channel',
            display_name: 'Channel',
            type: 'O',
            create_at: 1,
            update_at: 1,
            delete_at: 0,
            team_id: '123',
            header: '',
            purpose: '',
            last_post_at: 2,
            creator_id: 'me',
            total_msg_count: 20,
            extra_update_at: 0,
            shared: false,
            scheme_id: null,
            group_constrained: false,
        }];
        const myChannels: ChannelMembership[] = [
            {
                id: 'c',
                user_id: 'me',
                channel_id: 'c',
                last_post_at: 1617311494451,
                last_viewed_at: 1617311494451,
                last_update_at: 1617311494451,
                mention_count: 3,
                msg_count: 10,
                roles: 'guest',
                notify_props: {
                    desktop: 'default',
                    email: 'default',
                    mark_unread: 'mention',
                    push: 'mention',
                    ignore_channel_mentions: 'default',
                },
            },
        ];

        await operator.handleMyChannel({
            channels,
            myChannels,
            prepareRecordsOnly: false,
        });

        await updateMyChannelLastFetchedAt(serverUrl, 'c', 123456789, false);
        myChannels[0].last_viewed_at = 1617311494452;
        const updated = await operator.handleMyChannel({
            channels,
            myChannels,
            prepareRecordsOnly: false,
        });

        expect(updated[0]).toHaveProperty('lastFetchedAt', 123456789);
    });

    describe('=> HandleMyChannel: stale local unread counts', () => {
        const channelId = 'stale-dm';
        const channels: Channel[] = [{
            id: channelId,
            name: 'me__other',
            display_name: '',
            type: 'D',
            create_at: 1,
            update_at: 1,
            delete_at: 0,
            team_id: '',
            header: '',
            purpose: '',
            last_post_at: 1000,
            creator_id: 'other',
            total_msg_count: 1,
            total_msg_count_root: 1,
            extra_update_at: 0,
            shared: false,
            scheme_id: null,
            group_constrained: false,
        }];

        // The server says the channel is fully read: msg_count equals total_msg_count and there are no mentions.
        const buildMyChannels = (): ChannelMembership[] => [{
            id: channelId,
            user_id: 'me',
            channel_id: channelId,
            last_post_at: 1000,
            last_viewed_at: 2000,
            last_update_at: 2000,
            mention_count: 0,
            mention_count_root: 0,
            msg_count: 1,
            msg_count_root: 1,
            roles: 'channel_user',
            autotranslation_disabled: false,
            notify_props: {
                desktop: 'default',
                email: 'default',
                mark_unread: 'all',
                push: 'default',
                ignore_channel_mentions: 'default',
            },
        }];

        const setLocalRecord = async (changes: {messageCount?: number; mentionsCount?: number; lastPostAt?: number}) => {
            const record = await operator.database.get<MyChannelModel>(MY_CHANNEL).find(channelId);
            await operator.database.write(async () => {
                await record.update((r) => {
                    r.messageCount = changes.messageCount ?? r.messageCount;
                    r.mentionsCount = changes.mentionsCount ?? r.mentionsCount;
                    r.lastPostAt = changes.lastPostAt ?? r.lastPostAt;
                });
            });
        };

        beforeEach(async () => {
            await operator.handleMyChannel({channels, myChannels: buildMyChannels(), isCRTEnabled: false, prepareRecordsOnly: false});

            // The tests share one database, so start each one from the state the server reports.
            await setLocalRecord({messageCount: 0, mentionsCount: 0, lastPostAt: 1000});
        });

        afterEach(async () => {
            await operator.handleSystem({systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_CHANNEL_ID, value: ''}], prepareRecordsOnly: false});
        });

        it('should not rewrite a record that already matches the server', async () => {
            const updated = await operator.handleMyChannel({channels, myChannels: buildMyChannels(), isCRTEnabled: false, prepareRecordsOnly: false});
            expect(updated).toHaveLength(0);
        });

        it.each([
            ['mentionsCount', {mentionsCount: 1}],
            ['messageCount', {messageCount: 1}],
        ])('should repair a stale %s when isUnread is already false', async (_, changes) => {
            await setLocalRecord(changes);

            const updated = await operator.handleMyChannel({channels, myChannels: buildMyChannels(), isCRTEnabled: false, prepareRecordsOnly: false});
            expect(updated).toHaveLength(1);

            const record = await operator.database.get<MyChannelModel>(MY_CHANNEL).find(channelId);
            expect(record.isUnread).toBe(false);
            expect(record.messageCount).toBe(0);
            expect(record.mentionsCount).toBe(0);
        });

        it('should keep the message count of the channel on screen for the new messages banner', async () => {
            await operator.handleSystem({systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_CHANNEL_ID, value: channelId}], prepareRecordsOnly: false});
            await setLocalRecord({messageCount: 1});

            const updated = await operator.handleMyChannel({channels, myChannels: buildMyChannels(), isCRTEnabled: false, prepareRecordsOnly: false});
            expect(updated).toHaveLength(0);

            const record = await operator.database.get<MyChannelModel>(MY_CHANNEL).find(channelId);
            expect(record.messageCount).toBe(1);
        });

        it('should not let an older snapshot overwrite the counts of a newer record', async () => {
            await setLocalRecord({messageCount: 2, lastPostAt: 3000});

            const updated = await operator.handleMyChannel({channels, myChannels: buildMyChannels(), isCRTEnabled: false, prepareRecordsOnly: false});
            expect(updated).toHaveLength(0);

            const record = await operator.database.get<MyChannelModel>(MY_CHANNEL).find(channelId);
            expect(record.messageCount).toBe(2);
        });

        it('should repair a stale mentionsCount with collapsed reply threads enabled', async () => {
            await setLocalRecord({mentionsCount: 1});

            const updated = await operator.handleMyChannel({channels, myChannels: buildMyChannels(), isCRTEnabled: true, prepareRecordsOnly: false});
            expect(updated).toHaveLength(1);

            const record = await operator.database.get<MyChannelModel>(MY_CHANNEL).find(channelId);
            expect(record.mentionsCount).toBe(0);
        });
    });

    it('=> HandleChannelMembership: should write to the CHANNEL_MEMBERSHIP table', async () => {
        expect.assertions(2);
        const channelMemberships: ChannelMembership[] = [
            {
                id: '17bfnb1uwb8epewp4q3x3rx9go-9ciscaqbrpd6d8s68k76xb9bte',
                channel_id: '17bfnb1uwb8epewp4q3x3rx9go',
                user_id: '9ciscaqbrpd6d8s68k76xb9bte',
                roles: 'wqyby5r5pinxxdqhoaomtacdhc',
                last_viewed_at: 1613667352029,
                msg_count: 3864,
                mention_count: 0,
                notify_props: {
                    desktop: 'default',
                    email: 'default',
                    ignore_channel_mentions: 'default',
                    mark_unread: 'mention',
                    push: 'default',
                },
                last_update_at: 1613667352029,
                scheme_user: true,
                scheme_admin: false,
            },
            {
                id: '1yw6gxfr4bn1jbyp9nr7d53yew-9ciscaqbrpd6d8s68k76xb9bte',
                channel_id: '1yw6gxfr4bn1jbyp9nr7d53yew',
                user_id: '9ciscaqbrpd6d8s68k76xb9bte',
                roles: 'channel_user',
                last_viewed_at: 1615300540549,
                msg_count: 16,
                mention_count: 0,
                notify_props: {
                    desktop: 'default',
                    email: 'default',
                    ignore_channel_mentions: 'default',
                    mark_unread: 'all',
                    push: 'default',
                },
                last_update_at: 1615300540549,
                scheme_user: true,
                scheme_admin: false,
            },
        ];

        const spyOnHandleRecords = jest.spyOn(operator, 'handleRecords');

        await operator.handleChannelMembership({
            channelMemberships,
            prepareRecordsOnly: false,
        });

        expect(spyOnHandleRecords).toHaveBeenCalledTimes(1);
        expect(spyOnHandleRecords).toHaveBeenCalledWith({
            fieldName: 'user_id',
            createOrUpdateRawValues: channelMemberships,
            tableName: 'ChannelMembership',
            prepareRecordsOnly: false,
            buildKeyRecordBy: buildChannelMembershipKey,
            transformer: transformChannelMembershipRecord,
        }, 'handleChannelMembership');
    });
});
