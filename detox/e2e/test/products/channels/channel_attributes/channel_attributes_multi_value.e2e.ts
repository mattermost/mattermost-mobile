// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    makeChannelAttributeFieldNames,
    openChannel,
    requireOption,
    TEST_FIELD_OPTIONS,
} from '@support/channel_attributes_fixtures';
import {Channel, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelAttributeLabels} from '@support/ui/component';
import {ChannelInfoScreen, ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {reloadApp, timeouts} from '@support/utils';
import {by, element, expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

const {
    MULTI_VALUE_FIELD_NAME,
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
        it('MM-T6312_1 - should render each value of a multi-valued header attribute as its own chip', async () => {
            // # Create a multiselect header-designated field with two values set — exactly
            // # MAX_VISIBLE_CHIP_VALUES, so both render inline with no overflow.
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: MULTI_VALUE_FIELD_NAME,
                    fieldType: 'multiselect',
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{
                    field_id: channelFieldId,
                    value: [requireOption(optionIdsByName, 'HIGH'), requireOption(optionIdsByName, 'MEDIUM')],
                }],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
            await reloadApp();

            await ChannelListScreen.toBeVisible();
            await openChannel(channel.name);

            // * Each value is its own chip (indexed, since the field has more than one value),
            // * not a single chip with a joined "HIGH, MEDIUM" string.
            await waitFor(ChannelAttributeLabels.getChip(MULTI_VALUE_FIELD_NAME, 0)).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelAttributeLabels.getChipValue(MULTI_VALUE_FIELD_NAME, 0)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelAttributeLabels.getChip(MULTI_VALUE_FIELD_NAME, 1)).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelAttributeLabels.getChipValue(MULTI_VALUE_FIELD_NAME, 1)).toHaveText('MEDIUM').withTimeout(timeouts.TEN_SEC);

            // * The old joined-string rendering ("HIGH, MEDIUM" as one chip) is not present.
            await expect(element(by.text('HIGH, MEDIUM'))).not.toExist();

            // * Exactly 2 value chips fit inline (the boundary), so no overflow button.
            await expect(ChannelAttributeLabels.overflow).not.toBeVisible();

            await ChannelScreen.back();
        });

        it('MM-T6313_1 - should overflow a single attribute\'s excess values and list all its values in the +N sheet', async () => {
            // # Create a multiselect header-designated field with three values set — one more
            // # than MAX_VISIBLE_CHIP_VALUES, so the third value alone must trigger overflow
            // # even though it is the only designated attribute.
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: MULTI_VALUE_FIELD_NAME,
                    fieldType: 'multiselect',
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_header'],
                },
            );

            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{
                    field_id: channelFieldId,
                    value: [
                        requireOption(optionIdsByName, 'HIGH'),
                        requireOption(optionIdsByName, 'MEDIUM'),
                        requireOption(optionIdsByName, 'LOW'),
                    ],
                }],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
            await reloadApp();

            await ChannelListScreen.toBeVisible();
            await openChannel(channel.name);

            // * The first two values are visible inline; the third is not rendered inline at all.
            await waitFor(ChannelAttributeLabels.getChipValue(MULTI_VALUE_FIELD_NAME, 0)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelAttributeLabels.getChipValue(MULTI_VALUE_FIELD_NAME, 1)).toHaveText('MEDIUM').withTimeout(timeouts.TEN_SEC);
            await expect(ChannelAttributeLabels.getChip(MULTI_VALUE_FIELD_NAME, 2)).not.toExist();

            // * The overflow button is visible, and opening it lists the whole attribute — all
            // * three values, each its own chip, not only the one hidden from the header.
            await waitFor(ChannelAttributeLabels.overflow).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await ChannelAttributeLabels.overflow.tap();
            await waitFor(ChannelAttributeLabels.overflowSheet).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelAttributeLabels.getSheetChipValue(MULTI_VALUE_FIELD_NAME, 0)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);
            await expect(ChannelAttributeLabels.getSheetChipValue(MULTI_VALUE_FIELD_NAME, 1)).toHaveText('MEDIUM');
            await expect(ChannelAttributeLabels.getSheetChipValue(MULTI_VALUE_FIELD_NAME, 2)).toHaveText('LOW');

            // # Close the sheet first: it covers the header back button.
            await ChannelAttributeLabels.closeOverflowSheet();
            await ChannelScreen.back();
        });

        it('MM-T6314_1 - should render each value of a multi-valued attribute as its own chip in Channel Info', async () => {
            // # Create a multiselect info-designated field with three values set — Channel Info
            // # does not paginate, so all three should render as separate chips in one row.
            const {channelFieldId, optionIdsByName} = await Properties.apiSetupChannelAttributeField(
                siteOneUrl,
                {
                    fieldName: MULTI_VALUE_FIELD_NAME,
                    fieldType: 'multiselect',
                    options: TEST_FIELD_OPTIONS,
                    actions: ['display_label_info'],
                },
            );

            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {
                teamId: testTeam.id,
                prefix: 'channel',
                propertyValues: [{
                    field_id: channelFieldId,
                    value: [
                        requireOption(optionIdsByName, 'HIGH'),
                        requireOption(optionIdsByName, 'MEDIUM'),
                        requireOption(optionIdsByName, 'LOW'),
                    ],
                }],
            });
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);
            await reloadApp();

            await ChannelListScreen.toBeVisible();
            await openChannel(channel.name);

            await ChannelInfoScreen.open();

            // * All three values are visible as separate, indexed chips in the same row.
            await waitFor(element(by.id(`channel_info.attributes.${MULTI_VALUE_FIELD_NAME}.chip.0`))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(element(by.text('HIGH'))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(element(by.id(`channel_info.attributes.${MULTI_VALUE_FIELD_NAME}.chip.1`))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(element(by.text('MEDIUM'))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(element(by.id(`channel_info.attributes.${MULTI_VALUE_FIELD_NAME}.chip.2`))).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(element(by.text('LOW'))).toBeVisible().withTimeout(timeouts.TEN_SEC);

            // * The old joined-string rendering (all three values folded into one chip) is
            // * not present, in any value order the join could have produced.
            await expect(element(by.text('HIGH, MEDIUM, LOW'))).not.toExist();

            await ChannelInfoScreen.close();
            await ChannelScreen.back();
        });
    });
});
