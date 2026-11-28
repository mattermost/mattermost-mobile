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
import {reloadApp, timeouts} from '@support/utils';
import {by, element, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

const {
    TEST_FIELD_NAME,
    BANNER_MULTI_FIELD_NAME,
    BANNER_SELECT_FIELD_NAME,
    BANNER_TEXT_FIELD_NAME,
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
        it('MM-T6308_1 - should render the channel attribute banner when designated with display_banner_top', async () => {
            const multi = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: BANNER_MULTI_FIELD_NAME,
                    fieldType: 'multiselect',
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_banner_top'],
                },
            );
            const select = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: BANNER_SELECT_FIELD_NAME,
                    fieldType: 'select',
                    options: SECOND_FIELD_OPTIONS,
                    actions: ['display_banner_top'],
                },
            );
            const text = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: BANNER_TEXT_FIELD_NAME,
                    fieldType: 'text',
                    actions: ['display_banner_top'],
                },
            );

            // # Create the channel with mixed banner attribute values and no classification.
            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [
                    {
                        field_id: multi.channelFieldId,
                        value: [
                            requireOption(multi.optionIdsByName, 'HIGH'),
                            requireOption(multi.optionIdsByName, 'MEDIUM'),
                        ],
                    },
                    {field_id: select.channelFieldId, value: requireOption(select.optionIdsByName, 'HIGH2')},
                    {field_id: text.channelFieldId, value: 'operational note'},
                ],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);

            // The banner renders only once all three values are on the channel, and values
            // supplied at creation time are not always readable back straight away. Confirm
            // the server has them before looking at the UI, so a value that never landed
            // fails here saying so rather than as an absent banner further down.
            const bannerFieldIds = [multi.channelFieldId, select.channelFieldId, text.channelFieldId];
            if (!await Properties.waitForChannelAttributeValues(siteOneUrl, channel.id, bannerFieldIds)) {
                throw new Error('MM-T6308_1: the banner attribute values were not set on the channel, so the banner cannot render');
            }

            await assertOnReloadedApp(async () => {
                await openChannel(channel.name);

                // * Every designated attribute contributes in field order.
                await waitFor(element(by.id('channel.banner'))).toBeVisible().withTimeout(timeouts.TEN_SEC);
                await waitFor(element(by.text('HIGH, MEDIUM · HIGH2 · operational note'))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            });

            await ChannelScreen.back();
        });

        it('MM-T6310_1 - should update the chip when the attribute value changes', async () => {
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: TEST_FIELD_NAME,
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            // # Create the channel with HIGH as the initial value.
            const {channel, error: createError} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{field_id: channelFieldId, value: requireOption(optionIdsByName, 'HIGH')}],
            });
            if (!channel?.id) {
                throw new Error(`failed to create the channel for MM-T6310_1: ${JSON.stringify(createError ?? 'no channel and no error')}`);
            }
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
            await reloadApp();

            await ChannelListScreen.toBeVisible();
            await openChannel(channel.name);

            // * Chip shows HIGH initially.
            await waitFor(ChannelAttributeLabels.getChipValue(TEST_FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);

            // # Back out before changing the value so the app is on the channel list when reloaded.
            await ChannelScreen.back();

            // # Change the value to LOW via the API and reload.
            await Properties.apiSetChannelAttributeValue(siteOneUrl, channel.id, channelFieldId, requireOption(optionIdsByName, 'LOW'));
            await reloadApp();

            await ChannelListScreen.toBeVisible();
            await openChannel(channel.name);

            // * Chip now shows LOW; HIGH is no longer shown.
            await waitFor(ChannelAttributeLabels.getChipValue(TEST_FIELD_NAME)).toHaveText('LOW').withTimeout(timeouts.TEN_SEC);
            await waitFor(element(by.text('HIGH'))).not.toBeVisible().withTimeout(timeouts.FOUR_SEC);

            await ChannelScreen.back();
        });
    });
});
