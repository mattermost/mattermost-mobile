// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {disableChannelAttributes, enableChannelAttributes, setChannelAttributesRequired} from '@support/channel_attributes_test_helper';
import {Channel, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelAttributeForm} from '@support/ui/component';
import {ChannelListScreen, CreateOrEditChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts} from '@support/utils';
import {expect} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

// Server model.IsValidId requires exactly 26 alphanumeric characters.
const OPTION_IDS = {
    low: 'createlow0000000000000000000'.slice(0, 26),
    high: 'createhigh000000000000000000'.slice(0, 26),
} as const;

const FIELD_OPTIONS = [
    {id: OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 2},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const FIELD_SUFFIX = getRandomId(6);
const REQUIRED_FIELD_NAME = `createrequired_${FIELD_SUFFIX}`;
const SYSADMIN_FIELD_NAME = `createsysadmin_${FIELD_SUFFIX}`;
const OPTIONAL_FIELD_NAME = `createoptional_${FIELD_SUFFIX}`;
const ALL_FIELD_NAMES = [REQUIRED_FIELD_NAME, SYSADMIN_FIELD_NAME, OPTIONAL_FIELD_NAME];

const DISPLAY_ACTIONS = ['display_label_info', 'display_label_header'];

// Required attributes are server-wide, so this spec runs alone on the mutation server.
// Skipped below v12.0, where FeatureFlagChannelAttributes does not exist.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Setting values at channel creation', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let testTeam: any;
    let testChannel: any = null;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_creation_disabled');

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
            if (result.error) {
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

    // The app caches attribute fields for an hour and only refetches on reconnect, so reload
    // to make a newly created field show up.
    async function setupChannelAttributeField(opts: Parameters<typeof Properties.apiSetupChannelAttributeField>[1]) {
        const result = await Properties.apiSetupChannelAttributeField(siteOneUrl, opts);
        await reloadApp();
        await ChannelListScreen.toBeVisible();
        return result;
    }

    it('MM-T6330_4 - should not offer any attribute when the feature is disabled', async () => {
        // The field still exists server-side; only the client-side flag gate is under test.
        await setupChannelAttributeField({
            fieldName: REQUIRED_FIELD_NAME,
            options: FIELD_OPTIONS,
            actions: DISPLAY_ACTIONS,
            permissionValues: 'member',
            required: true,
        });

        // Flag is server-wide; the finally turns it back on for the next test.
        if (!await disableChannelAttributes(siteOneUrl)) {
            throw new Error('MM-T6330_4 could not disable ChannelAttributes');
        }
        try {
            await reloadApp();
            await ChannelListScreen.toBeVisible();
            await CreateOrEditChannelScreen.openCreateChannel();

            await ChannelAttributeForm.toNotBeVisible();
            await expect(CreateOrEditChannelScreen.purposeInput).toBeVisible();

            await CreateOrEditChannelScreen.close();
        } finally {
            await enableChannelAttributes(siteOneUrl);
            await reloadApp();
        }
    });
});
