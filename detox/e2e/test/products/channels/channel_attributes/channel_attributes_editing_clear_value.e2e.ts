// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {withArchivedChannel} from '@support/channel_attributes_fixtures';
import {setChannelAttributesRequired} from '@support/channel_attributes_test_helper';
import {Channel, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelInfoAttributes} from '@support/ui/component';
import {ChannelInfoScreen, ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

// Server model.IsValidId requires exactly 26 alphanumeric characters.
const OPTION_IDS = {
    low: 'editlow00000000000000000000'.slice(0, 26),
    medium: 'editmedium000000000000000000'.slice(0, 26),
    high: 'edithigh0000000000000000000'.slice(0, 26),
} as const;

// Rank ascends with sensitivity: raise_only allows low -> high, refuses high -> low.
const FIELD_OPTIONS = [
    {id: OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: OPTION_IDS.medium, name: 'MEDIUM', color: '#FFA500', rank: 2},
    {id: OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 3},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const FIELD_SUFFIX = getRandomId(6);
const FIELD_NAME = `editable_${FIELD_SUFFIX}`;

// The app only explains a permission lock when another row is editable (shouldShowLockReason),
// so MM-T6322_* add this always-editable sibling.
const SIBLING_FIELD_NAME = `sibling_${FIELD_SUFFIX}`;
const ALL_FIELD_NAMES = [FIELD_NAME, SIBLING_FIELD_NAME];

const DISPLAY_ACTIONS = ['display_label_info', 'display_label_header'];

// Detox's expect only takes elements, so plain values are checked by hand.
function assertStoredValue(stored: unknown, expected: string) {
    if (stored !== expected) {
        throw new Error(`Expected the server to hold "${expected}" for ${FIELD_NAME}, got ${JSON.stringify(stored)}`);
    }
}

function assertStoredValueUnset(stored: unknown) {
    if (stored !== null && stored !== '' && stored !== undefined) {
        throw new Error(`Expected the server to hold no value for ${FIELD_NAME}, got ${JSON.stringify(stored)}`);
    }
}

async function openChannel(channelName: string) {
    await waitFor(ChannelListScreen.headerTeamDisplayName).toExist().withTimeout(timeouts.TEN_SEC * 3);
    await wait(timeouts.TWO_SEC);
    await ChannelScreen.open('channels', channelName);
}

// Required attributes are server-wide, so this spec runs alone on the mutation server.
// Skipped below v12.0, where FeatureFlagChannelAttributes does not exist.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Setting values from Channel Info', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let testTeam: any;
    let testChannel: any = null;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_editing_clear_value');

        // An interrupted run may have left a required field that blocks channel creation.
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, ALL_FIELD_NAMES);
        await assertServerBaseline(siteOneUrl, ['FeatureFlags.ChannelAttributes']);
        await setChannelAttributesRequired(siteOneUrl, true);

        const {team} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'});
        testTeam = team;
        const {user} = await User.apiCreateUser(siteOneUrl, {prefix: 'user'});
        testUser = user;
        await Team.apiAddUserToTeam(siteOneUrl, testUser.id, testTeam.id);

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    afterAll(async () => {
        let cleanupError: unknown;
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, ALL_FIELD_NAMES);
        } catch (error) {
            cleanupError ??= error;
        }

        if (canMutateServer) {
            try {
                await setChannelAttributesRequired(siteOneUrl, false);
            } catch (error) {
                cleanupError ??= error;
            }
        }

        try {
            await HomeScreen.logout();
        } catch (error) {
            cleanupError ??= error;
        }

        if (cleanupError) {
            throw cleanupError;
        }
    });

    beforeEach(async () => {
        await ChannelListScreen.toBeVisible();
    });

    afterEach(async () => {
        let cleanupError: unknown;
        if (testChannel) {
            const result = await Channel.apiDeleteChannel(siteOneUrl, testChannel.id);
            if (result.error && result.error.id !== 'api.channel.delete_channel.deleted.app_error') {
                cleanupError = new Error(`Failed to delete test channel: ${JSON.stringify(result.error)}`);
            }
            testChannel = null;
        }
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, ALL_FIELD_NAMES);
        } catch (error) {
            cleanupError ??= error;
        }

        if (cleanupError) {
            throw cleanupError;
        }
    });

    // permissionValues defaults to 'member' so a plain channel member can edit; the production
    // 'admin' tier is covered as a denial.
    async function setupChannelWithAttribute(opts: {
        changePolicy?: 'any' | 'raise_only' | 'lower_only' | 'never';
        permissionValues?: 'none' | 'sysadmin' | 'admin' | 'member';
        value?: string;
        required?: boolean;
        withEditableSibling?: boolean;
    } = {}) {
        const {channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id, prefix: 'channel'});
        if (!channel) {
            throw new Error('setupChannelWithAttribute failed to create its channel');
        }
        testChannel = channel;
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);

        // testUser joins as a plain member; promote to channel admin.
        await Channel.apiUpdateChannelMemberSchemeRoles(siteOneUrl, testUser.id, channel.id, true);

        const setupFields = async () => {
            const {channelFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
                fieldName: FIELD_NAME,
                options: FIELD_OPTIONS,
                actions: DISPLAY_ACTIONS,
                changePolicy: opts.changePolicy,
                permissionValues: opts.permissionValues ?? 'member',
                required: Boolean(opts.required),
            });

            if (opts.withEditableSibling) {
                await Properties.apiSetupChannelAttributeField(siteOneUrl, {
                    fieldName: SIBLING_FIELD_NAME,
                    options: FIELD_OPTIONS,
                    actions: DISPLAY_ACTIONS,
                    permissionValues: 'member',
                    required: true,
                });
            }

            return channelFieldId;
        };

        // Archive the channel while creating required fields so backfill skips it, leaving
        // any unset attribute empty once restored.
        const channelFieldId = (opts.required || opts.withEditableSibling) ?await withArchivedChannel(siteOneUrl, channel.id, setupFields) :await setupFields();

        if (opts.value) {
            await Properties.apiSetChannelAttributeValue(siteOneUrl, channel.id, channelFieldId, opts.value);
        }

        await reloadApp();
        await ChannelListScreen.toBeVisible();
        await openChannel(channel.name);
        await ChannelInfoScreen.open();
        await ChannelInfoAttributes.toBeVisible();

        return {channelFieldId, channel};
    }

    it('MM-T6320_4 - should clear a value under an any policy', async () => {
        // Optional: the server rejects clearing a required field under any change_policy.
        const {channelFieldId, channel} = await setupChannelWithAttribute({changePolicy: 'any', value: OPTION_IDS.medium});

        // # Clear the value.
        await ChannelInfoAttributes.openEditor(FIELD_NAME);
        await waitFor(ChannelInfoAttributes.getEditorClear(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelInfoAttributes.getEditorClear(FIELD_NAME).tap();

        // * Optional unset attributes are hidden, so the whole section goes away.
        await ChannelInfoAttributes.toNotBeVisible();

        // * The server holds nothing for the field.
        assertStoredValueUnset(await Properties.apiGetChannelAttributeValue(siteOneUrl, channel.id, channelFieldId));

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T6320_5 - should not offer clearing for a required attribute', async () => {
        const {channelFieldId, channel} = await setupChannelWithAttribute({changePolicy: 'any', value: OPTION_IDS.medium, required: true});

        // # Open the required attribute's editor.
        await ChannelInfoAttributes.openEditor(FIELD_NAME);

        // * Invalid clearing is unavailable rather than deferred to a server error.
        await expect(ChannelInfoAttributes.getEditorClear(FIELD_NAME)).not.toExist();

        // * The server still holds the value.
        assertStoredValue(await Properties.apiGetChannelAttributeValue(siteOneUrl, channel.id, channelFieldId), OPTION_IDS.medium);

        await ChannelInfoAttributes.closeEditor(FIELD_NAME);
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
