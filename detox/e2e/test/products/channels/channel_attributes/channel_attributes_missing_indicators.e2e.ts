// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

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
import {ChannelAttributeLabels, ChannelAttributesMissingNotice, ChannelInfoAttributes} from '@support/ui/component';
import {
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

// Server model.IsValidId requires exactly 26 alphanumeric characters.
const OPTION_IDS = {
    low: 'missingindlow0000000000000'.slice(0, 26),
    high: 'missingindhigh000000000000'.slice(0, 26),
    signal: 'missingindsignal0000000000'.slice(0, 26),
} as const;

const FIELD_OPTIONS = [
    {id: OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 2},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const FIELD_NAME = `missingind_${getRandomId(6)}`;

// An optional field with a value, so its header chip shows once the channel's values have synced.
const SIGNAL_FIELD_NAME = `missingsig_${getRandomId(6)}`;

const channelsCategory = 'channels';

async function switchToTeam(teamId: string) {
    try {
        await waitFor(ChannelListScreen.getTeamItemNotSelected(teamId)).toExist().withTimeout(timeouts.FOUR_SEC);
        await ChannelListScreen.getTeamItemNotSelected(teamId).tap();
    } catch {
        // Already the selected team.
    }
    await waitFor(ChannelListScreen.getTeamItemSelected(teamId)).toExist().withTimeout(timeouts.TEN_SEC);
}

// Channel Info opens with the field's editor already up. Wait for the sheet, not the screen:
// on iOS the sheet covers enough of Channel Info that the screen fails the visibility threshold.
async function pickFromFocusedEditor(optionId: string) {
    await waitFor(ChannelInfoAttributes.getEditorSheet(FIELD_NAME)).toBeVisible().withTimeout(timeouts.HALF_MIN);
    await ChannelInfoAttributes.selectOption(FIELD_NAME, optionId);
    await ChannelInfoScreen.close();
}

// Required attributes are server-wide, so this spec runs alone on the mutation server.
// Skipped below v12.0, where FeatureFlagChannelAttributes does not exist.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Missing required value indicators', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let memberUser: any;
    let teamA: any;
    let teamB: any;
    let teamC: any;
    let teamAOffTopic: any;
    let teamBOffTopic: any;
    let teamCOffTopic: any;
    let channelFieldId: string;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_missing_indicators');

        // An interrupted run may have left a required field behind.
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [FIELD_NAME, SIGNAL_FIELD_NAME]);
        await assertServerBaseline(siteOneUrl, ['FeatureFlags.ChannelAttributes']);
        await setChannelAttributesRequired(siteOneUrl, true);

        // # A required, admin-tier select field shown in the header; existing channels are backfilled.
        ({channelFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: FIELD_NAME,
            fieldType: 'select',
            options: FIELD_OPTIONS,
            permissionValues: 'admin',
            actions: ['display_label_header'],
            required: true,
        }));
        const {channelFieldId: signalFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: SIGNAL_FIELD_NAME,
            fieldType: 'select',
            options: [{id: OPTION_IDS.signal, name: 'SYNCED', color: '#0000FF', rank: 1}],
            permissionValues: 'admin',
            actions: ['display_label_header'],
        });

        ({user: testUser} = await User.apiCreateUser(siteOneUrl, {prefix: 'user'}));
        ({user: memberUser} = await User.apiCreateUser(siteOneUrl, {prefix: 'member'}));

        // # Teams created by the test user: their Off-Topic has no value, and the user administers it.
        await User.apiLogin(siteOneUrl, testUser);
        ({team: teamA} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        ({team: teamB} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        ({team: teamC} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        await User.apiAdminLogin(siteOneUrl);
        ({channel: teamAOffTopic} = await Channel.apiGetChannelByName(siteOneUrl, teamA.id, 'off-topic'));
        ({channel: teamBOffTopic} = await Channel.apiGetChannelByName(siteOneUrl, teamB.id, 'off-topic'));
        ({channel: teamCOffTopic} = await Channel.apiGetChannelByName(siteOneUrl, teamC.id, 'off-topic'));

        // # The second user is a plain member of team C and its Off-Topic.
        await Team.apiAddUserToTeam(siteOneUrl, memberUser.id, teamC.id);
        await Channel.apiAddUserToChannel(siteOneUrl, memberUser.id, teamCOffTopic.id);
        await Properties.apiSetChannelAttributeValue(siteOneUrl, teamCOffTopic.id, signalFieldId, OPTION_IDS.signal);

        await reloadApp();
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    afterAll(async () => {
        let cleanupError: unknown;
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [FIELD_NAME, SIGNAL_FIELD_NAME]);
        } catch (error) {
            cleanupError ??= error;
        }

        // Deleting the teams takes their channels with them.
        for (const team of [teamA, teamB, teamC]) {
            if (team) {
                // eslint-disable-next-line no-await-in-loop
                const result = await Team.apiDeleteTeam(siteOneUrl, team.id);
                if (result.error) {
                    cleanupError ??= new Error(`Failed to delete team: ${JSON.stringify(result.error)}`);
                }
            }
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

    it('should show the missing-values notice and header chip to a channel admin and clear them once set', async () => {
        // # Open team A's Off-Topic.
        await switchToTeam(teamA.id);
        await ChannelScreen.open(channelsCategory, teamAOffTopic.name);

        // * The notice and the placeholder chip are shown.
        await ChannelAttributesMissingNotice.toBeVisible();
        await waitFor(ChannelAttributeLabels.getSetValueChip(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Tap Add values and pick a value in the editor Channel Info opens with.
        await ChannelAttributesMissingNotice.tapAddValues();
        await pickFromFocusedEditor(OPTION_IDS.high);

        // * The notice and the placeholder are gone, and the value chip is shown.
        await ChannelAttributesMissingNotice.toNotExist();
        await waitFor(ChannelAttributeLabels.getSetValueChip(FIELD_NAME)).not.toExist().withTimeout(timeouts.TEN_SEC);
        await waitFor(ChannelAttributeLabels.getChipValue(FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);

        await ChannelScreen.back();
    });

    it('should open the editor from the header placeholder chip', async () => {
        // # Open team B's Off-Topic and tap the placeholder chip.
        await switchToTeam(teamB.id);
        await ChannelScreen.open(channelsCategory, teamBOffTopic.name);
        await waitFor(ChannelAttributeLabels.getSetValueChip(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelAttributeLabels.getSetValueChip(FIELD_NAME).tap();

        // # Pick a value in the editor Channel Info opens with.
        await pickFromFocusedEditor(OPTION_IDS.low);

        // * The server holds the value.
        const stored = await Properties.apiGetChannelAttributeValue(siteOneUrl, teamBOffTopic.id, channelFieldId);
        if (stored !== OPTION_IDS.low) {
            throw new Error(`Expected the server to hold "${OPTION_IDS.low}" for ${FIELD_NAME}, got ${JSON.stringify(stored)}`);
        }

        await ChannelScreen.back();
    });

    it('should not show indicators to a plain member', async () => {
        // # Log in as the plain member and open team C's Off-Topic, which still lacks the value.
        await HomeScreen.logout();
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(memberUser);

        // The member is only on team C, so there is no team sidebar to switch with.
        await ChannelScreen.open(channelsCategory, teamCOffTopic.name);

        // * Once the channel's values have synced, neither the notice nor a placeholder chip appears.
        await waitFor(ChannelAttributeLabels.getChipValue(SIGNAL_FIELD_NAME)).toHaveText('SYNCED').withTimeout(timeouts.TEN_SEC);
        await expect(ChannelAttributesMissingNotice.notice).not.toExist();
        await expect(ChannelAttributeLabels.getSetValueChip(FIELD_NAME)).not.toExist();

        await ChannelScreen.back();
    });
});
