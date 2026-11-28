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
import {Channel, Preference, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelAttributeLabels} from '@support/ui/component';
import {ChannelInfoScreen, ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {reloadApp, timeouts, wait} from '@support/utils';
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
        it('MM-T6304_1 - should not render attribute chips on a DM channel', async () => {
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            // # Create a second user for the DM. DMs are server-global; no shared team needed.
            const {user: dmTarget} = await User.apiCreateUser(siteOneUrl);

            // # Create the DM and record it as opened, which keeps it in the sidebar after the reload
            // (filterAutoclosedDMs hides a read DM with no view or open time). A post would do that by
            // leaving it unread, but it reaches this device as a push and over the websocket while
            // reloadApp below runs: on Android one landing during the reload was followed by SQLite
            // corruption of the server database (4e2a508, e3e8916).
            const {channel: dmChannel} = await Channel.apiCreateDirectChannel(siteOneUrl, [testUser.id, dmTarget.id]);
            testChannel = dmChannel;
            const {error: openTimeError} = await Preference.apiSaveUserPreferences(siteOneUrl, testUser.id, [
                {user_id: testUser.id, category: 'channel_open_time', name: dmChannel.id, value: String(Date.now())},
            ]);
            if (openTimeError) {
                throw new Error(`Failed to save the DM open time: ${JSON.stringify(openTimeError)}`);
            }

            // # Set an attribute value on the DM channel (server accepts it; mobile must not show it).
            await Properties.apiSetChannelAttributeValue(siteOneUrl, dmChannel.id, channelFieldId, requireOption(optionIdsByName, 'HIGH'));
            await reloadApp();

            await ChannelListScreen.toBeVisible();

            // # Navigate to the DM — DMs appear under 'direct_messages' category.
            // Channel item testIDs use channel.name, which for DMs is userId__userId,
            // NOT the other user's username.
            await waitFor(element(by.id('channel_list_header.team_display_name'))).toExist().withTimeout(timeouts.TEN_SEC * 3);
            await wait(timeouts.TWO_SEC);
            await ChannelScreen.open('direct_messages', dmChannel.name);

            // * No chips on a DM.
            await ChannelAttributeLabels.toNotBeVisible();

            await ChannelScreen.back();
        });

        it('MM-T6305_1 - should show a set attribute in Channel Info even with no display location', async () => {
            // # Channel Info lists attributes by value, so a field shown nowhere else still appears.
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: [],
                },
            );

            // # Create the channel with the attribute value at creation time.
            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{field_id: channelFieldId, value: requireOption(optionIdsByName, 'MEDIUM')}],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
            await assertOnReloadedApp(async () => {
                await openChannel(channel.name);

                // # Open Channel Info.
                await ChannelInfoScreen.open();

                // * The attributes section and the field row with a chip are visible.
                await waitFor(element(by.id('channel_info.attributes'))).toBeVisible().withTimeout(timeouts.TEN_SEC);
                await waitFor(element(by.id(`channel_info.attributes.${TEST_FIELD_NAME}`))).toBeVisible().withTimeout(timeouts.TEN_SEC);
                await waitFor(element(by.id(`channel_info.attributes.${TEST_FIELD_NAME}.chip`))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            });

            await ChannelInfoScreen.close();
            await ChannelScreen.back();
        });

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
