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
        requireMutationServer('channel_attributes_editing_raise_only_policy');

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

    it('MM-T6321_1 - should offer only the higher options, and no clear, under a raise_only policy', async () => {
        await setupChannelWithAttribute({changePolicy: 'raise_only', value: OPTION_IDS.medium});

        // # Open the sheet.
        await ChannelInfoAttributes.openEditor(FIELD_NAME);

        // * Only the higher option is offered; the current and lower ones are not choices.
        await waitFor(ChannelInfoAttributes.getEditorOption(FIELD_NAME, OPTION_IDS.high)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(ChannelInfoAttributes.getEditorOption(FIELD_NAME, OPTION_IDS.low)).not.toBeVisible();
        await expect(ChannelInfoAttributes.getEditorOption(FIELD_NAME, OPTION_IDS.medium)).not.toBeVisible();

        // * The server refuses a clear under a directional policy.
        await expect(ChannelInfoAttributes.getEditorClear(FIELD_NAME)).not.toBeVisible();

        // # Raise the value.
        await ChannelInfoAttributes.selectOption(FIELD_NAME, OPTION_IDS.high);
        await waitFor(ChannelInfoAttributes.getChipValue(FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T6321_2 - should render read-only with a reason once a raise_only policy is exhausted', async () => {
        await setupChannelWithAttribute({changePolicy: 'raise_only', value: OPTION_IDS.high});

        // * The row is not editable — there is nowhere left to raise to.
        await waitFor(ChannelInfoAttributes.getRow(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(ChannelInfoAttributes.getEditableRow(FIELD_NAME)).not.toExist();

        // * Shown with a reason, not hidden, so the channel does not look unmarked.
        await waitFor(ChannelInfoAttributes.getLockReason(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(ChannelInfoAttributes.getChipValue(FIELD_NAME)).toHaveText('HIGH');

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
