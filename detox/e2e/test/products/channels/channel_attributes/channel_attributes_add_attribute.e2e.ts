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
    low: 'addlow000000000000000000000'.slice(0, 26),
    high: 'addhigh00000000000000000000'.slice(0, 26),
} as const;

const FIELD_OPTIONS = [
    {id: OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 2},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const FIELD_SUFFIX = getRandomId(6);
const REQUIRED_FIELD_NAME = `addreq_${FIELD_SUFFIX}`;
const OPTIONAL_FIELD_NAME = `addopt_${FIELD_SUFFIX}`;

// A second optional field keeps Add attribute visible after the first is set, so the spec
// checks what the picker offers instead of whether the button is gone, which depends on
// any other optional field present on the server.
const EXTRA_FIELD_NAME = `addext_${FIELD_SUFFIX}`;
const ALL_FIELD_NAMES = [REQUIRED_FIELD_NAME, OPTIONAL_FIELD_NAME, EXTRA_FIELD_NAME];

const DISPLAY_ACTIONS = ['display_label_info', 'display_label_header'];

async function openChannel(channelName: string) {
    await waitFor(ChannelListScreen.headerTeamDisplayName).toExist().withTimeout(timeouts.TEN_SEC * 3);
    await wait(timeouts.TWO_SEC);
    await ChannelScreen.open('channels', channelName);
}

// Required attributes are server-wide, so this spec runs alone on the mutation server.
// Skipped below v12.0, where FeatureFlagChannelAttributes does not exist.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Add attribute from Channel Info', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let testTeam: any;
    let testChannel: any = null;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_add_attribute');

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

    // A required and two optional attributes, all unset, on a channel testUser administers.
    async function setupChannelWithRequiredAndOptional() {
        const {channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id, prefix: 'channel'});
        if (!channel) {
            throw new Error('setupChannelWithRequiredAndOptional failed to create its channel');
        }
        testChannel = channel;
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
        await Channel.apiUpdateChannelMemberSchemeRoles(siteOneUrl, testUser.id, channel.id, true);

        // Archived while the required field is created so backfill leaves it unset.
        const optionalFieldId = await withArchivedChannel(siteOneUrl, channel.id, async () => {
            await Properties.apiSetupChannelAttributeField(siteOneUrl, {
                fieldName: REQUIRED_FIELD_NAME,
                options: FIELD_OPTIONS,
                actions: DISPLAY_ACTIONS,
                permissionValues: 'member',
                required: true,
            });
            const {channelFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
                fieldName: OPTIONAL_FIELD_NAME,
                options: FIELD_OPTIONS,
                actions: DISPLAY_ACTIONS,
                permissionValues: 'member',
                required: false,
            });
            await Properties.apiSetupChannelAttributeField(siteOneUrl, {
                fieldName: EXTRA_FIELD_NAME,
                options: FIELD_OPTIONS,
                actions: DISPLAY_ACTIONS,
                permissionValues: 'member',
                required: false,
            });
            return channelFieldId;
        });

        await reloadApp();
        await ChannelListScreen.toBeVisible();
        await openChannel(channel.name);
        await ChannelInfoScreen.open();
        await ChannelInfoAttributes.toBeVisible();

        return {channel, optionalFieldId};
    }

    it('should offer an optional attribute through Add attribute while a required one is missing', async () => {
        const {channel, optionalFieldId} = await setupChannelWithRequiredAndOptional();

        // * The required attribute is listed asking for a value; the optional one is not listed yet.
        await waitFor(ChannelInfoAttributes.getMissingValue(REQUIRED_FIELD_NAME)).toHaveText('Select a value').withTimeout(timeouts.TEN_SEC);
        await expect(ChannelInfoAttributes.getRow(OPTIONAL_FIELD_NAME)).not.toExist();

        // # Open Add attribute.
        await ChannelInfoAttributes.openAddSheet();

        // * It offers the optional attribute and not the required one, which already has a row.
        await expect(ChannelInfoAttributes.getAddSheetItem(OPTIONAL_FIELD_NAME)).toBeVisible();
        await expect(ChannelInfoAttributes.getAddSheetItem(REQUIRED_FIELD_NAME)).not.toExist();

        // # Pick the optional attribute and choose a value in the editor it opens.
        await ChannelInfoAttributes.getAddSheetItem(OPTIONAL_FIELD_NAME).tap();
        await waitFor(ChannelInfoAttributes.getEditorSheet(OPTIONAL_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelInfoAttributes.selectOption(OPTIONAL_FIELD_NAME, OPTION_IDS.high);

        // * The optional attribute now has a row with its value.
        await waitFor(ChannelInfoAttributes.getChipValue(OPTIONAL_FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);

        // * Add attribute no longer offers it, and still offers the other unset optional attribute.
        await ChannelInfoAttributes.openAddSheet();
        await expect(ChannelInfoAttributes.getAddSheetItem(OPTIONAL_FIELD_NAME)).not.toExist();
        await expect(ChannelInfoAttributes.getAddSheetItem(EXTRA_FIELD_NAME)).toBeVisible();
        await ChannelInfoAttributes.closeAddSheet();

        // * The server holds the value. The write starts as the editor closes, so poll for it.
        let stored: unknown;
        for (let attempt = 0; attempt < 10 && stored !== OPTION_IDS.high; attempt++) {
            // eslint-disable-next-line no-await-in-loop
            stored = await Properties.apiGetChannelAttributeValue(siteOneUrl, channel.id, optionalFieldId);
            if (stored !== OPTION_IDS.high) {
                // eslint-disable-next-line no-await-in-loop
                await wait(timeouts.HALF_SEC);
            }
        }
        if (stored !== OPTION_IDS.high) {
            throw new Error(`Expected the server to hold "${OPTION_IDS.high}" for ${OPTIONAL_FIELD_NAME}, got ${JSON.stringify(stored)}`);
        }

        // * The required attribute still asks for a value.
        await expect(ChannelInfoAttributes.getMissingValue(REQUIRED_FIELD_NAME)).toBeVisible();

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
