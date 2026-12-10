// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {firstValueFrom} from 'rxjs';

import {setAccessControlGroupId} from '@actions/local/channel_attributes';
import {General, License, Permissions} from '@constants';
import {CHANNEL_ATTRIBUTE_OBJECT_TYPE, FEATURE_FLAG_CHANNEL_ATTRIBUTES, FEATURE_FLAG_CHANNEL_ATTRIBUTES_REQUIRED} from '@constants/channel_attributes';
import {CLASSIFICATIONS_FIELD_NAME, FEATURE_FLAG_CLASSIFICATION_MARKINGS} from '@constants/classification';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import EphemeralStore from '@store/ephemeral_store';
import TestHelper from '@test/test_helper';

import {
    observeChannelAttributeCreationBlocked,
    observeChannelAttributePermissions,
    observeCreatableChannelAttributeFields,
    observeFixableMissingChannelAttributes,
    observeRequiredAttributesToAskForChannel,
    observeRequiredAttributesToAskForGroupMessageConversion,
} from './channel_attributes';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';
import type {ChannelAttributeField, RequiredAttributesToAsk} from '@utils/channel_attributes';

const serverUrl = 'channel-attributes.query.test.com';
const channelId = 'channel-1';
const userId = 'user-1';
const groupId = 'access_control';

let database: Database;
let operator: ServerDataOperator;

const seedUser = async (roles: string) => {
    await operator.handleUsers({
        users: [TestHelper.fakeUser({id: userId, roles})],
        prepareRecordsOnly: false,
    });
    await operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_USER_ID, value: userId}],
        prepareRecordsOnly: false,
    });
};

const seedChannel = (overrides?: Partial<Channel>) => operator.handleChannel({
    channels: [TestHelper.fakeChannel({
        id: channelId,
        type: General.OPEN_CHANNEL,
        delete_at: 0,
        ...overrides,
    })],
    prepareRecordsOnly: false,
});

const seedRole = (name: string, permissions: string[]) => operator.handleRole({
    roles: [{id: name, name, permissions}],
    prepareRecordsOnly: false,
});

const makeField = (overrides?: Partial<PropertyField>): PropertyField => ({
    id: 'field-1',
    group_id: groupId,
    name: 'sensitivity',
    type: 'select',
    object_type: CHANNEL_ATTRIBUTE_OBJECT_TYPE,
    target_type: 'channel',
    target_id: '',
    delete_at: 0,
    create_at: 1000,
    update_at: 1000,
    attrs: {required: true},
    permission_values: 'member',
    ...overrides,
});

const seedFields = (fields: PropertyField[]) => operator.handlePropertyFields({fields, prepareRecordsOnly: false});

// First server version that accepts creator-tier values on create and values on group message conversion.
const PENDING_ATTRIBUTES_SERVER_VERSION = '12.3.0';

const seedFlags = async ({requiredEnforced = true, classificationAvailable = true, version = '12.2.0'} = {}) => {
    await operator.handleSystem({
        systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: License.SKU_SHORT_NAME.EnterpriseAdvanced}}],
        prepareRecordsOnly: false,
    });
    await operator.handleConfigs({
        configs: [
            {id: 'BuildEnterpriseReady', value: 'true'},
            {id: FEATURE_FLAG_CHANNEL_ATTRIBUTES, value: 'true'},
            {id: FEATURE_FLAG_CHANNEL_ATTRIBUTES_REQUIRED, value: String(requiredEnforced)},
            {id: FEATURE_FLAG_CLASSIFICATION_MARKINGS, value: String(classificationAvailable)},
            {id: 'Version', value: version},
        ],
        configsToDelete: [],
        prepareRecordsOnly: false,
    });
};

beforeEach(async () => {
    await DatabaseManager.init([serverUrl]);
    const db = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
    database = db.database;
    operator = db.operator;
});

afterEach(async () => {
    await DatabaseManager.destroyServerDatabase(serverUrl);
});

describe('observeChannelAttributePermissions', () => {
    it('should resolve the public-channel properties permission on an open channel', async () => {
        await seedUser('channel_admin');
        await seedChannel({type: General.OPEN_CHANNEL});
        await seedRole('channel_admin', [Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions).toEqual({
            canManageChannelProperties: true,
            canManageChannelRoles: false,
            canManageSystem: false,
        });
    });

    it('should resolve the private-channel properties permission on a private channel', async () => {
        await seedUser('channel_admin');
        await seedChannel({type: General.PRIVATE_CHANNEL});
        await seedRole('channel_admin', [Permissions.MANAGE_PRIVATE_CHANNEL_PROPERTIES]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions.canManageChannelProperties).toBe(true);
    });

    it('should not accept the public permission on a private channel', async () => {
        await seedUser('channel_admin');
        await seedChannel({type: General.PRIVATE_CHANNEL});
        await seedRole('channel_admin', [Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions.canManageChannelProperties).toBe(false);
    });

    it('should report the two tier permissions separately', async () => {
        await seedUser('system_admin');
        await seedChannel();
        await seedRole('system_admin', [
            Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES,
            Permissions.MANAGE_CHANNEL_ROLES,
            Permissions.MANAGE_SYSTEM,
        ]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions).toEqual({
            canManageChannelProperties: true,
            canManageChannelRoles: true,
            canManageSystem: true,
        });
    });

    it('should resolve to nothing on a DM, where mobile offers no attributes', async () => {
        await seedUser('system_admin');
        await seedChannel({type: General.DM_CHANNEL});
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM, Permissions.MANAGE_CHANNEL_ROLES]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions.canManageChannelProperties).toBe(false);
        expect(permissions.canManageSystem).toBe(false);
    });

    it('should resolve to nothing on a GM', async () => {
        await seedUser('system_admin');
        await seedChannel({type: General.GM_CHANNEL});
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions.canManageSystem).toBe(false);
    });

    it('should resolve to nothing on an archived channel', async () => {
        await seedUser('system_admin');
        await seedChannel({delete_at: 1234});
        await seedRole('system_admin', [Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES, Permissions.MANAGE_SYSTEM]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions.canManageChannelProperties).toBe(false);
    });

    it('should resolve to nothing when the channel is not in the database', async () => {
        await seedUser('system_admin');
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, 'missing-channel'));

        expect(permissions.canManageSystem).toBe(false);
    });

    it('should resolve to nothing when there is no current user', async () => {
        await seedChannel();
        await seedRole('system_admin', [Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES]);

        const permissions = await firstValueFrom(observeChannelAttributePermissions(database, channelId));

        expect(permissions.canManageChannelProperties).toBe(false);
    });
});

describe('observeCreatableChannelAttributeFields', () => {
    beforeEach(async () => {
        await setAccessControlGroupId(serverUrl, groupId);
        await seedFlags();
    });

    it('should include a required, member-tier field for any user', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1'})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields.map((f) => f.id)).toEqual(['f1']);
    });

    it('should include a required creator-tier field for any user', async () => {
        await seedFlags({version: PENDING_ATTRIBUTES_SERVER_VERSION});
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'creator'})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields.map((f) => f.id)).toEqual(['f1']);
    });

    it('should drop a required creator-tier field on a server that refuses it on create', async () => {
        await seedFlags({version: '12.2.0'});
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'creator'})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields).toHaveLength(0);
    });

    it('should drop an optional field: it is reachable later, not at creation', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', attrs: {required: false}})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields).toHaveLength(0);
    });

    it('should drop a required sysadmin-tier field from a caller without manage_system', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'sysadmin'})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields).toHaveLength(0);
    });

    it('should include a required sysadmin-tier field for a caller with manage_system', async () => {
        await seedUser('system_admin');
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM]);
        await seedFields([makeField({id: 'f1', permission_values: 'sysadmin'})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields.map((f) => f.id)).toEqual(['f1']);
    });

    it('should drop a required field with no mobile editor', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', type: 'date'})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields).toHaveLength(0);
    });

    it('should order the result the same way as Channel Info', async () => {
        await seedUser('system_user');
        await seedFields([
            makeField({id: 'f-b', name: 'b-field', attrs: {required: true, sort_order: 2}}),
            makeField({id: 'f-a', name: 'a-field', attrs: {required: true, sort_order: 1}}),
        ]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields.map((f) => f.id)).toEqual(['f-a', 'f-b']);
    });

    it('should offer only classification, as optional, while required attributes are not enforced', async () => {
        await seedFlags({requiredEnforced: false});
        await seedUser('system_user');
        await seedFields([
            makeField({id: 'f-class', name: CLASSIFICATIONS_FIELD_NAME}),
            makeField({id: 'f-other'}),
        ]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields).toHaveLength(1);
        expect(fields[0].id).toBe('f-class');
        expect(fields[0].attrs?.required).toBe(false);
    });

    it('should not offer a required classification while classification markings are off', async () => {
        await seedFlags({classificationAvailable: false});
        await seedUser('system_user');
        await seedFields([makeField({id: 'f-class', name: CLASSIFICATIONS_FIELD_NAME})]);

        const fields = await firstValueFrom(observeCreatableChannelAttributeFields(database));

        expect(fields).toHaveLength(0);
    });

    it('should re-emit when the required flag is turned off at runtime', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1'})]);

        const emissions: ChannelAttributeField[][] = [];
        const subscription = observeCreatableChannelAttributeFields(database).subscribe((fields) => {
            emissions.push(fields);
        });

        await seedFlags({requiredEnforced: false});
        await new Promise((resolve) => setTimeout(resolve, 0));
        subscription.unsubscribe();

        expect(emissions[0].map((f) => f.id)).toEqual(['f1']);
        expect(emissions[emissions.length - 1]).toHaveLength(0);
    });

    describe('re-emission on an in-place field edit', () => {
        const emissionsWhile = async (mutate: () => Promise<void>) => {
            const emissions: ChannelAttributeField[][] = [];
            const subscription = observeCreatableChannelAttributeFields(database).subscribe((fields) => {
                emissions.push(fields);
            });

            await mutate();
            await new Promise((resolve) => setTimeout(resolve, 0));

            subscription.unsubscribe();
            return emissions;
        };

        it('should re-emit when the field is renamed', async () => {
            // update_at moves too, as in a real server edit: the observable does not watch
            // the name column, so a rename alone would never reach it.
            await seedUser('system_user');
            await seedFields([makeField({id: 'f1', name: 'original'})]);

            const emissions = await emissionsWhile(async () => {
                await seedFields([makeField({id: 'f1', name: 'renamed', update_at: 2000})]);
            });

            expect(emissions.length).toBeGreaterThan(1);
            expect(emissions[emissions.length - 1][0].name).toBe('renamed');
        });

        it('should re-emit when an option is added to the field', async () => {
            const option = {id: 'opt-1', name: 'Low', color: '#00AA00', rank: 1};
            await seedUser('system_user');
            await seedFields([makeField({id: 'f1', attrs: {required: true, options: []}})]);

            const emissions = await emissionsWhile(async () => {
                await seedFields([makeField({id: 'f1', attrs: {required: true, options: [option]}})]);
            });

            expect(emissions.length).toBeGreaterThan(1);
            expect(emissions[emissions.length - 1][0].attrs?.options).toHaveLength(1);
        });

        it('should re-emit when sort_order changes', async () => {
            await seedUser('system_user');
            await seedFields([
                makeField({id: 'f-a', name: 'a-field', attrs: {required: true, sort_order: 1}}),
                makeField({id: 'f-b', name: 'b-field', attrs: {required: true, sort_order: 2}}),
            ]);

            const emissions = await emissionsWhile(async () => {
                await seedFields([makeField({id: 'f-a', name: 'a-field', attrs: {required: true, sort_order: 3}})]);
            });

            expect(emissions.length).toBeGreaterThan(1);
            expect(emissions[emissions.length - 1].map((f) => f.id)).toEqual(['f-b', 'f-a']);
        });
    });
});

describe('observeChannelAttributeCreationBlocked', () => {
    beforeEach(async () => {
        await setAccessControlGroupId(serverUrl, groupId);
        await seedFlags();
    });

    it('should report blocked for a required, member-tier field with no mobile editor', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', type: 'date'})]);

        const blocked = await firstValueFrom(observeChannelAttributeCreationBlocked(database));

        expect(blocked).toBe(true);
    });

    it('should not report blocked for a required, editable field', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1'})]);

        const blocked = await firstValueFrom(observeChannelAttributeCreationBlocked(database));

        expect(blocked).toBe(false);
    });

    it('should not report blocked for an optional field with no mobile editor: nothing requires it', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', type: 'date', attrs: {required: false}})]);

        const blocked = await firstValueFrom(observeChannelAttributeCreationBlocked(database));

        expect(blocked).toBe(false);
    });

    it('should not report blocked for a sysadmin-tier field with no mobile editor when the caller lacks manage_system: the server drops the requirement too', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', type: 'date', permission_values: 'sysadmin'})]);

        const blocked = await firstValueFrom(observeChannelAttributeCreationBlocked(database));

        expect(blocked).toBe(false);
    });

    it('should report blocked for a sysadmin-tier field with no mobile editor when the caller has manage_system', async () => {
        await seedUser('system_admin');
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM]);
        await seedFields([makeField({id: 'f1', type: 'date', permission_values: 'sysadmin'})]);

        const blocked = await firstValueFrom(observeChannelAttributeCreationBlocked(database));

        expect(blocked).toBe(true);
    });

    it('should release the block when the required flag is turned off at runtime', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', type: 'date'})]);

        const emissions: boolean[] = [];
        const subscription = observeChannelAttributeCreationBlocked(database).subscribe((blocked) => {
            emissions.push(blocked);
        });

        await seedFlags({requiredEnforced: false});
        await new Promise((resolve) => setTimeout(resolve, 0));
        subscription.unsubscribe();

        expect(emissions).toEqual([true, false]);
    });
});

describe('observeRequiredAttributesToAskForChannel', () => {
    const teamId = 'team-1';
    const OPTIONS = [{id: 'opt-a', name: 'A'}, {id: 'opt-b', name: 'B'}];

    // A team admin who is not a member of the channel: no channel roles, only team roles.
    const seedTeamAdmin = async () => {
        await seedUser('system_user');
        await operator.handleMyTeam({myTeams: [{id: teamId, roles: 'team_user team_admin'}], prepareRecordsOnly: false});
        await seedRole('system_user', []);
        await seedRole('team_user', []);
        await seedRole('team_admin', [Permissions.MANAGE_CHANNEL_ROLES]);
    };

    const seedValue = (fieldId: string, value: string) => operator.handlePropertyValues({
        values: [{
            id: `value-${fieldId}`,
            group_id: groupId,
            field_id: fieldId,
            target_id: channelId,
            target_type: 'channel',
            value,
            create_at: 1000,
            update_at: 1000,
            delete_at: 0,
        }],
        prepareRecordsOnly: false,
    });

    beforeEach(async () => {
        await setAccessControlGroupId(serverUrl, groupId);
        await seedFlags();
    });

    it('should still resolve the fields to ask for on an archived channel', async () => {
        await seedTeamAdmin();
        await seedChannel({team_id: teamId, delete_at: 1234});
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result.fields.map((f) => f.id)).toEqual(['f1']);
    });

    it('should let a team admin who is not a channel member set an admin field through team roles', async () => {
        await seedTeamAdmin();
        await seedChannel({team_id: teamId});
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result).toEqual({fields: [expect.objectContaining({id: 'f1'})], blocked: false, flagged: false});
    });

    it('should flag a member field for a team admin who is not a channel member', async () => {
        await seedTeamAdmin();
        await seedChannel({team_id: teamId});
        await seedFields([makeField({id: 'f1', permission_values: 'member', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result).toEqual({fields: [], blocked: false, flagged: true});
    });

    it('should let the channel creator set a creator field', async () => {
        await seedUser('system_user');
        await seedRole('system_user', []);
        await seedChannel({team_id: teamId, creator_id: userId});
        await seedFields([makeField({id: 'f1', permission_values: 'creator' as unknown as PermissionLevel, attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result.fields.map((f) => f.id)).toEqual(['f1']);
    });

    it('should re-emit without the field once its value arrives', async () => {
        await seedTeamAdmin();
        await seedChannel({team_id: teamId});
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const emissions: RequiredAttributesToAsk[] = [];
        const subscription = observeRequiredAttributesToAskForChannel(database, channelId).subscribe((result) => {
            emissions.push(result);
        });

        await seedValue('f1', 'opt-a');
        await new Promise((resolve) => setTimeout(resolve, 0));
        subscription.unsubscribe();

        expect(emissions[0].fields.map((f) => f.id)).toEqual(['f1']);
        expect(emissions[emissions.length - 1].fields).toHaveLength(0);
    });

    it('should resolve to nothing on a DM', async () => {
        await seedUser('system_admin');
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM]);
        await seedChannel({type: General.DM_CHANNEL});
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });

    it('should resolve to nothing while required attributes are not enforced', async () => {
        await seedFlags({requiredEnforced: false});
        await seedTeamAdmin();
        await seedChannel({team_id: teamId});
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });

    it('should resolve to nothing on a server whose privacy and restore endpoints ignore the values', async () => {
        await seedFlags({version: '12.1.0'});
        await seedTeamAdmin();
        await seedChannel({team_id: teamId});
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForChannel(database, channelId));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });
});

describe('observeFixableMissingChannelAttributes', () => {
    const OPTIONS = [{id: 'opt-a', name: 'A'}, {id: 'opt-b', name: 'B'}];
    const adminField = () => makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}});

    const seedMember = async (channelRoles: string, userRoles = 'system_user') => {
        await seedUser(userRoles);
        await seedRole('system_user', []);
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM, Permissions.MANAGE_CHANNEL_ROLES, Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES]);
        await seedRole('channel_user', [Permissions.READ_CHANNEL]);
        await seedRole('channel_admin', [Permissions.MANAGE_CHANNEL_ROLES, Permissions.MANAGE_PUBLIC_CHANNEL_PROPERTIES]);
        const channel = TestHelper.fakeChannel({id: channelId, type: General.OPEN_CHANNEL, delete_at: 0});
        await operator.handleChannel({channels: [channel], prepareRecordsOnly: false});
        await operator.handleMyChannel({
            channels: [channel],
            myChannels: [TestHelper.fakeChannelMember({id: channelId, channel_id: channelId, user_id: userId, roles: channelRoles})],
            prepareRecordsOnly: false,
        });
    };

    const seedValue = (fieldId: string, value: string) => operator.handlePropertyValues({
        values: [{
            id: `value-${fieldId}`,
            group_id: groupId,
            field_id: fieldId,
            target_id: channelId,
            target_type: 'channel',
            value,
            create_at: 1000,
            update_at: 1000,
            delete_at: 0,
        }],
        prepareRecordsOnly: false,
    });

    beforeEach(async () => {
        await setAccessControlGroupId(serverUrl, groupId);
        await seedFlags();
        EphemeralStore.setChannelAttributeValuesSynced(serverUrl, channelId);
    });

    afterEach(() => {
        EphemeralStore.clearChannelAttributeValuesSynced(serverUrl);
    });

    it('should show nothing until the channel values have been fetched', async () => {
        EphemeralStore.unsetChannelAttributeValuesSynced(serverUrl, channelId);
        await seedMember('channel_user channel_admin');
        await seedFields([adminField()]);

        const emissions: ChannelAttributeField[][] = [];
        const subscription = observeFixableMissingChannelAttributes(database, channelId).subscribe((fields) => {
            emissions.push(fields);
        });

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(emissions[emissions.length - 1]).toHaveLength(0);

        EphemeralStore.setChannelAttributeValuesSynced(serverUrl, channelId);
        await new Promise((resolve) => setTimeout(resolve, 0));
        subscription.unsubscribe();

        expect(emissions[emissions.length - 1].map((f) => f.id)).toEqual(['f1']);
    });

    it('should show a channel admin a missing admin-tier field', async () => {
        await seedMember('channel_user channel_admin');
        await seedFields([adminField()]);

        const result = await firstValueFrom(observeFixableMissingChannelAttributes(database, channelId));

        expect(result.map((f) => f.id)).toEqual(['f1']);
    });

    it('should leave out a creator-level field that Channel Info will not offer', async () => {
        await seedMember('channel_user channel_admin');
        await seedFields([makeField({id: 'f1', permission_values: 'creator', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeFixableMissingChannelAttributes(database, channelId));

        expect(result).toHaveLength(0);
    });

    it('should show a plain member nothing', async () => {
        await seedMember('channel_user');
        await seedFields([makeField({id: 'f1', permission_values: 'member', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeFixableMissingChannelAttributes(database, channelId));

        expect(result).toHaveLength(0);
    });

    it('should empty once the missing value arrives', async () => {
        await seedMember('channel_user channel_admin');
        await seedFields([adminField()]);

        const emissions: ChannelAttributeField[][] = [];
        const subscription = observeFixableMissingChannelAttributes(database, channelId).subscribe((fields) => {
            emissions.push(fields);
        });

        await seedValue('f1', 'opt-a');
        await new Promise((resolve) => setTimeout(resolve, 0));
        subscription.unsubscribe();

        expect(emissions[0].map((f) => f.id)).toEqual(['f1']);
        expect(emissions[emissions.length - 1]).toHaveLength(0);
    });

    it('should show a system admin who is not a channel admin a missing field', async () => {
        await seedMember('channel_user', 'system_user system_admin');
        await seedFields([adminField()]);

        const result = await firstValueFrom(observeFixableMissingChannelAttributes(database, channelId));

        expect(result.map((f) => f.id)).toEqual(['f1']);
    });
    it('should show nothing while required attributes are not enforced', async () => {
        await seedFlags({requiredEnforced: false});
        await seedMember('channel_user channel_admin');
        await seedFields([adminField()]);

        const result = await firstValueFrom(observeFixableMissingChannelAttributes(database, channelId));

        expect(result).toHaveLength(0);
    });

    it('should show nothing without an Enterprise Advanced license', async () => {
        await operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'false'}}],
            prepareRecordsOnly: false,
        });
        await seedMember('channel_user channel_admin');
        await seedFields([adminField()]);

        const result = await firstValueFrom(observeFixableMissingChannelAttributes(database, channelId));

        expect(result).toHaveLength(0);
    });
});

describe('observeRequiredAttributesToAskForGroupMessageConversion', () => {
    const OPTIONS = [{id: 'opt-a', name: 'A'}, {id: 'opt-b', name: 'B'}];

    beforeEach(async () => {
        await setAccessControlGroupId(serverUrl, groupId);
        await seedFlags({version: PENDING_ATTRIBUTES_SERVER_VERSION});
    });

    it('should ask a plain user for a required admin field', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForGroupMessageConversion(database));

        expect(result.fields.map((f) => f.id)).toEqual(['f1']);
        expect(result.blocked).toBe(false);
        expect(result.flagged).toBe(false);
    });

    it('should not ask a plain user for a required sysadmin field', async () => {
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'sysadmin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForGroupMessageConversion(database));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });

    it('should ask a system admin for a required sysadmin field', async () => {
        await seedUser('system_admin');
        await seedRole('system_admin', [Permissions.MANAGE_SYSTEM]);
        await seedFields([makeField({id: 'f1', permission_values: 'sysadmin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForGroupMessageConversion(database));

        expect(result.fields.map((f) => f.id)).toEqual(['f1']);
    });

    it('should ask for nothing while required attributes are not enforced', async () => {
        await seedFlags({requiredEnforced: false, version: PENDING_ATTRIBUTES_SERVER_VERSION});
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForGroupMessageConversion(database));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });

    it('should ask for nothing on a server that ignores conversion values', async () => {
        await seedFlags({version: '12.2.0'});
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForGroupMessageConversion(database));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });

    it('should ask for nothing without an Enterprise Advanced license', async () => {
        await operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'false'}}],
            prepareRecordsOnly: false,
        });
        await seedUser('system_user');
        await seedFields([makeField({id: 'f1', permission_values: 'admin', attrs: {required: true, options: OPTIONS}})]);

        const result = await firstValueFrom(observeRequiredAttributesToAskForGroupMessageConversion(database));

        expect(result).toEqual({fields: [], blocked: false, flagged: false});
    });
});
