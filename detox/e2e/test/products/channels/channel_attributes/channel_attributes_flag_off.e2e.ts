// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    makeChannelAttributeFieldNames,
    openChannel,
    setupRequiredFieldLeftUnset,
    TEST_FIELD_OPTIONS,
} from '@support/channel_attributes_fixtures';
import {enableChannelAttributes, setChannelAttributesRequired} from '@support/channel_attributes_test_helper';
import {Channel, Properties, Team, User} from '@support/server_api';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelInfoAttributes} from '@support/ui/component';
import {ChannelInfoScreen, ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {reloadApp, timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

const {TEST_FIELD_NAME, ALL_TEST_FIELD_NAMES} = makeChannelAttributeFieldNames();

// Turns ChannelAttributes off and creates a required attribute, both server-wide, so this runs
// alone on the mutation server (detox/e2e/server_mutation_specs.json).
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Flag off and required attributes', () => {
    const serverOneDisplayName = 'Server 1';

    // False when the flag could not be confirmed off; the flag-off beforeAll then fails so its
    // tests are not reported as passed.

    let testUser: any;
    let testTeam: any;
    let testChannel: any = null;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_flag_off');

        // A required field left by an interrupted run blocks channel creation, so clear first.
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [...ALL_TEST_FIELD_NAMES]);
        await enableChannelAttributes(siteOneUrl);

        const teamResult = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'});
        testTeam = teamResult.team;
        const userResult = await User.apiCreateUser(siteOneUrl, {prefix: 'user'});
        testUser = userResult.user;
        await Team.apiAddUserToTeam(siteOneUrl, testUser.id, testTeam.id);

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    afterAll(async () => {
        if (!canMutateServer) {
            await HomeScreen.logout();
            return;
        }

        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [...ALL_TEST_FIELD_NAMES]);

            // Hand the server back at baseline for the next spec on it.
            await enableChannelAttributes(siteOneUrl);
        } finally {
            await HomeScreen.logout();
        }
    });

    beforeEach(async () => {
        await ChannelListScreen.toBeVisible();
    });

    afterEach(async () => {
        if (!canMutateServer) {
            return;
        }
        if (testChannel) {
            await Channel.apiDeleteChannel(siteOneUrl, testChannel.id);
            testChannel = null;
        }
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [...ALL_TEST_FIELD_NAMES]);
    });

    describe('with a required attribute', () => {
        beforeAll(async () => {
            if (canMutateServer) {
                await setChannelAttributesRequired(siteOneUrl, true);
            }
        });

        afterAll(async () => {
            if (canMutateServer) {
                await setChannelAttributesRequired(siteOneUrl, false);
            }
        });

        it('MM-T6306_1 - should ask a channel admin for a value for a required attribute with no value in Channel Info', async () => {
            // # Create the channel BEFORE the required attribute field exists, then archive it
            // # around field setup so the required-attribute backfill skips it (MM-70717), leaving
            // # this active channel without a value after restore.
            const {channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id, prefix: 'channel'});
            testChannel = channel;
            await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channel.id);

            // Channel Info shows a required-but-unset attribute only to channel admins.
            await Channel.apiUpdateChannelMemberSchemeRoles(siteOneUrl, testUser.id, channel.id, true);

            // # Now create the required field while the channel is archived so backfill skips it.
            await setupRequiredFieldLeftUnset(siteOneUrl, channel.id, {
                fieldName: TEST_FIELD_NAME,
                options: TEST_FIELD_OPTIONS,
                actions: ['display_label_info'],
            });

            await reloadApp();

            await ChannelListScreen.toBeVisible();
            await openChannel(channel.name);

            // # Open Channel Info.
            await ChannelInfoScreen.open();

            // * Required row is listed asking the channel admin for a value, not as "Not set".
            await waitFor(ChannelInfoScreen.attributes).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelInfoScreen.getAttributeRow(TEST_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await waitFor(ChannelInfoAttributes.getMissingValue(TEST_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
            await expect(ChannelInfoAttributes.getNotSet(TEST_FIELD_NAME)).not.toExist();

            await ChannelInfoScreen.close();
            await ChannelScreen.back();
        });
    });
});
