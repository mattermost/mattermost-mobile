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
import {ChannelInfoScreen, ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {by, element, expect, waitFor} from 'detox';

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
        it('MM-T6307_1 - should not show optional unset attribute row in Channel Info', async () => {
            // # Create an optional info-designated field.
            await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_info'],
                    required: false,
                },
            );

            // # A second info-designated field, this one set, is the control. An unset field and a
            // # switched-off feature both render nothing, so without it this test passes either way.
            const {channelFieldId: controlFieldId, optionIdsByName: controlOptions} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: SECOND_FIELD_NAME,
                    options: SECOND_FIELD_OPTIONS,
                    actions: ['display_label_info'],
                    required: false,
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

            await assertOnReloadedApp(async () => {
                await openChannel(channel.name);

                // # Open Channel Info.
                await ChannelInfoScreen.open();

                // * The control row renders, so the feature is live in the app.
                await waitFor(element(by.id(`channel_info.attributes.${SECOND_FIELD_NAME}`))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            });

            // * The unset field contributes no row of its own.
            await expect(element(by.id(`channel_info.attributes.${TEST_FIELD_NAME}`))).not.toBeVisible();

            await ChannelInfoScreen.close();
            await ChannelScreen.back();
        });
    });
});
