// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    assertOnReloadedApp,
    makeChannelAttributeFieldNames,
    openChannel,
    requireOption,
    SECOND_FIELD_OPTIONS,
    TEST_FIELD_OPTIONS,
} from '@support/channel_attributes_fixtures';
import {Channel, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelAttributeLabels} from '@support/ui/component';
import {ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

const {
    TEST_FIELD_NAME,
    SECOND_FIELD_NAME,
    ALL_TEST_FIELD_NAMES,
} = makeChannelAttributeFieldNames();

// The flag-off tests and the required-attribute test change server-wide state, so they live in
// channel_attributes_flag_off.e2e.ts on the mutation server.
// FeatureFlagChannelAttributes exists on server master (v12.0+) only. On 11.x the key is absent,
// so the server baseline cannot turn it on.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Header chips and Channel Info section', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let testTeam: any;

    // Set per-test; cleared and deleted in afterEach. null = no regular channel created this test.
    let testChannel: any = null;

    beforeAll(async () => {
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [...ALL_TEST_FIELD_NAMES]);
        await assertServerBaseline(siteOneUrl, ['FeatureFlags.ChannelAttributes']);

        // Create a shared team and user. Channels are created per-test so that each test can
        // supply property_values at creation time matching its required attribute fields.
        const teamResult = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'});
        testTeam = teamResult.team;
        const userResult = await User.apiCreateUser(siteOneUrl, {prefix: 'user'});
        testUser = userResult.user;
        await Team.apiAddUserToTeam(siteOneUrl, testUser.id, testTeam.id);

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    afterAll(async () => {
        let cleanupError: unknown;
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [...ALL_TEST_FIELD_NAMES]);
        } catch (error) {
            cleanupError = error;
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
        // Every test starts from the channel list. If a previous test left the app on the channel
        // screen or channel info sheet, Detox navigation will desync without this guard.
        await ChannelListScreen.toBeVisible();
    });

    afterEach(async () => {
        let cleanupError: unknown;

        // Delete the per-test channel so attribute fields on it do not leak into the next test.
        if (testChannel) {
            if (testChannel.type !== 'D') {
                const result = await Channel.apiDeleteChannel(siteOneUrl, testChannel.id);
                if (result.error) {
                    cleanupError = new Error(`Failed to delete test channel: ${JSON.stringify(result.error)}`);
                }
            }
            testChannel = null;
        }
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [...ALL_TEST_FIELD_NAMES]);
        } catch (error) {
            cleanupError ??= error;
        }

        if (cleanupError) {
            throw cleanupError;
        }
    });

    describe('with the flag on', () => {
        it('MM-T6301_1 - should render an attribute chip in the channel header when a value is set and the flag is on', async () => {
            // # Create a header-designated attribute field.
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            // # Create the channel with the attribute value supplied at creation time, mirroring
            // # real-world channel creation flow when the ChannelAttributes flag is on.
            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{field_id: channelFieldId, value: requireOption(optionIdsByName, 'HIGH')}],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);

            // # Navigate to the channel.
            await assertOnReloadedApp(async () => {
                await openChannel(channel.name);

                // * The HIGH chip is visible.
                await waitFor(ChannelAttributeLabels.getChip(TEST_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
                await waitFor(ChannelAttributeLabels.getChipValue(TEST_FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);
            });

            await ChannelScreen.back();
        });

        it('MM-T6302_1 - should not render a chip for an unset optional attribute', async () => {
            // # Create an optional header-designated field.
            await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            // # A second field, this one set, is the control. An unset field and a switched-off
            // # feature both render nothing, so without it this test passes either way.
            const {channelFieldId: controlFieldId, optionIdsByName: controlOptions} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: SECOND_FIELD_NAME,
                    options: SECOND_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            // # Create the channel with only the control value set — TEST_FIELD_NAME stays unset.
            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{field_id: controlFieldId, value: requireOption(controlOptions, 'HIGH2')}],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);

            // # Navigate to the channel.
            await assertOnReloadedApp(async () => {
                await openChannel(channel.name);

                // * The control chip renders, so the feature is live in the app.
                await waitFor(ChannelAttributeLabels.getChip(SECOND_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
            });

            // * The unset field contributes no chip of its own.
            await expect(ChannelAttributeLabels.getChip(TEST_FIELD_NAME)).not.toBeVisible();

            await ChannelScreen.back();
        });

        it('MM-T6303_1 - should render both chips inline when exactly 2 attributes are designated for the header', async () => {
            // # Create two header-designated fields.
            const {channelFieldId: field1Id, optionIdsByName: opts1} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );
            const {channelFieldId: field2Id, optionIdsByName: opts2} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: SECOND_FIELD_NAME,
                    options: SECOND_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            // # Create the channel with both values set at creation time.
            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [
                    {field_id: field1Id, value: requireOption(opts1, 'HIGH')},
                    {field_id: field2Id, value: requireOption(opts2, 'HIGH2')},
                ],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);

            // # Navigate to the channel. With MAX_VISIBLE_CHIPS=2 and exactly 2 fields, both fit
            // # inline and no overflow +N button should be shown.
            await assertOnReloadedApp(async () => {
                await openChannel(channel.name);

                // * Both chips visible.
                await waitFor(ChannelAttributeLabels.getChip(TEST_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
                await waitFor(ChannelAttributeLabels.getChip(SECOND_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
            });

            // * No overflow button — count equals MAX_VISIBLE_CHIPS exactly.
            await expect(ChannelAttributeLabels.overflow).not.toBeVisible();

            await ChannelScreen.back();
        });
    });
});
