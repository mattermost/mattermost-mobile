// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {setChannelAttributesRequired} from '@support/channel_attributes_test_helper';
import {Channel, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelAttributeForm} from '@support/ui/component';
import {ChannelListScreen, ChannelScreen, CreateOrEditChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts} from '@support/utils';
import {waitFor} from 'detox';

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
        requireMutationServer('channel_attributes_creation_required');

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

    async function tapCreateAndWaitForChannelWithAttributes() {
        const errorText = CreateOrEditChannelScreen.errorText;
        await CreateOrEditChannelScreen.createButton.tap();
        await ChannelScreen.dismissScheduledPostTooltip();

        try {
            await waitFor(ChannelScreen.channelScreen).toExist().withTimeout(timeouts.HALF_MIN);
        } catch (error) {
            await waitFor(errorText).toExist().withTimeout(timeouts.FOUR_SEC);
            const attributes = await errorText.getAttributes() as {text?: string};
            throw new Error(`Channel creation failed: ${attributes.text ?? String(error)}`);
        }
    }

    async function createChannelWithDisplayName(displayName: string) {
        await CreateOrEditChannelScreen.displayNameInput.replaceText(displayName);
        await tapCreateAndWaitForChannelWithAttributes();
        await ChannelScreen.toBeVisible();
        const {channel} = await Channel.apiGetChannelByName(siteOneUrl, testTeam.id, displayName);
        if (!channel) {
            throw new Error(`Created channel "${displayName}" was not returned by the server`);
        }
        testChannel = channel;
        return channel;
    }

    it('MM-T6330_3 - should not show an attribute the creator cannot set, and still allow creation', async () => {
        // # The server refuses Required on a field channel creators cannot set, so the field stays optional.
        const {channelFieldId} = await setupChannelAttributeField({
            fieldName: SYSADMIN_FIELD_NAME,
            options: FIELD_OPTIONS,
            actions: DISPLAY_ACTIONS,
            permissionValues: 'sysadmin',
            required: false,
        });

        // * Backfill first so the missing-values check is not what refuses the save.
        // * Required is then refused because channel creators cannot set a sysadmin-tier field.
        await Properties.apiBackfillChannelAttribute(siteOneUrl, channelFieldId, OPTION_IDS.low);
        let refusal = '';
        try {
            await Properties.apiSetChannelAttributeFieldRequired(siteOneUrl, channelFieldId, true);
        } catch (error) {
            refusal = String(error);
        }
        if (!refusal.includes('app.property_field.required_unfillable.app_error')) {
            throw new Error(`Expected the server to refuse Required on a field the creator cannot set, got: ${refusal || 'no error'}`);
        }

        await CreateOrEditChannelScreen.openCreateChannel();

        // * The creator cannot set the field, so the form does not ask for it.
        await ChannelAttributeForm.toNotBeVisible();

        const channel = await createChannelWithDisplayName('created-no-sysadmin');

        // * Nothing was written for the field the creator could not set.
        const stored = await Properties.apiGetChannelAttributeValue(siteOneUrl, channel.id, channelFieldId);
        if (stored !== null && stored !== '' && stored !== undefined) {
            throw new Error(`Expected no value for ${SYSADMIN_FIELD_NAME}, got ${JSON.stringify(stored)}`);
        }

        await ChannelScreen.back();
    });
});
