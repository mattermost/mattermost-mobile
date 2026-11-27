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
import {Alert, ChannelAttributeForm} from '@support/ui/component';
import {
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelRequiredAttributesScreen,
    ChannelScreen,
    ChannelSettingsScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    closeArchivedChannel,
    openArchivedChannel,
    postArchivedChannelSentinel,
} from '@support/ui/screen';
import {getRandomId, isAndroid, reloadApp, timeouts, wait, waitForElementToNotExist} from '@support/utils';
import {expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

const MISSING_REQUIRED_ERROR_ID = 'api.channel.create_channel.missing_required_attributes.app_error';

// Server model.IsValidId requires exactly 26 alphanumeric characters.
const OPTION_IDS = {
    low: 'privunarchlow00000000000000'.slice(0, 26),
    high: 'privunarchhigh0000000000000'.slice(0, 26),
} as const;

const FIELD_OPTIONS = [
    {id: OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 2},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const FIELD_NAME = `privunarch_${getRandomId(6)}`;

const channelsCategory = 'channels';

function expectRefused(result: {error?: {id?: string}; status?: number}, action: string) {
    if (result.status !== 400 || result.error?.id !== MISSING_REQUIRED_ERROR_ID) {
        throw new Error(`Expected ${action} to be refused for a missing required attribute, got ${JSON.stringify(result)}`);
    }
}

async function getChannelOrThrow(channelId: string) {
    const {channel, error} = await Channel.apiGetChannel(siteOneUrl, channelId);
    if (!channel) {
        throw new Error(`Failed to read channel ${channelId}: ${JSON.stringify(error)}`);
    }
    return channel;
}

async function assertStoredValue(channelId: string, fieldId: string, expected: string) {
    const stored = await Properties.apiGetChannelAttributeValue(siteOneUrl, channelId, fieldId);
    if (stored !== expected) {
        throw new Error(`Expected the server to hold "${expected}" for ${FIELD_NAME}, got ${JSON.stringify(stored)}`);
    }
}

async function switchToTeam(teamId: string) {
    try {
        await waitFor(ChannelListScreen.getTeamItemNotSelected(teamId)).toExist().withTimeout(timeouts.FOUR_SEC);
        await ChannelListScreen.getTeamItemNotSelected(teamId).tap();
    } catch {
        // Already the selected team.
    }
    await waitFor(ChannelListScreen.getTeamItemSelected(teamId)).toExist().withTimeout(timeouts.TEN_SEC);
}

async function openChannelSettings() {
    await ChannelInfoScreen.open();
    await ChannelInfoScreen.openChannelSettings();
    await ChannelSettingsScreen.toBeVisible();
}

// Required attributes are server-wide, so this spec runs alone on the mutation server.
// Skipped below v12.0, where FeatureFlagChannelAttributes does not exist.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Required values when converting to private and unarchiving', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let teamA: any;
    let teamB: any;
    let teamC: any;
    let archivedChannel: any;
    let archivedSentinel: {sentinel: string; postId: string};
    let probeChannel: any;
    let teamBOffTopic: any;
    let teamCOffTopic: any;
    let channelFieldId: string;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_private_unarchive');

        // An interrupted run may have left a required field behind.
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [FIELD_NAME]);
        await assertServerBaseline(siteOneUrl, ['FeatureFlags.ChannelAttributes']);
        await setChannelAttributesRequired(siteOneUrl, true);

        // # Team A, with the test user as team admin (manage_team, manage_channel_roles, convert to private).
        ({team: teamA} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        ({user: testUser} = await User.apiCreateUser(siteOneUrl, {prefix: 'user'}));
        await Team.apiAddUserToTeam(siteOneUrl, testUser.id, teamA.id);
        await Team.apiUpdateTeamMemberSchemeRoles(siteOneUrl, teamA.id, testUser.id, true);

        // # Two archived channels the user belongs to, archived before the field exists so the backfill skips them.
        ({channel: archivedChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: teamA.id, prefix: 'archived'}));
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, archivedChannel.id);
        archivedSentinel = await postArchivedChannelSentinel(archivedChannel.id);
        await Channel.apiDeleteChannel(siteOneUrl, archivedChannel.id);

        ({channel: probeChannel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: teamA.id, prefix: 'probe'}));
        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, probeChannel.id);
        await Channel.apiDeleteChannel(siteOneUrl, probeChannel.id);

        // # A required, admin-tier select field.
        ({channelFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: FIELD_NAME,
            fieldType: 'select',
            options: FIELD_OPTIONS,
            permissionValues: 'admin',
            required: true,
        }));

        // # Teams B and C created by the user: their default channels have no value, and the user administers them.
        await User.apiLogin(siteOneUrl, testUser);
        ({team: teamB} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        ({team: teamC} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        await User.apiAdminLogin(siteOneUrl);
        ({channel: teamBOffTopic} = await Channel.apiGetChannelByName(siteOneUrl, teamB.id, 'off-topic'));
        ({channel: teamCOffTopic} = await Channel.apiGetChannelByName(siteOneUrl, teamC.id, 'off-topic'));

        // * Precondition: the server enforces required attributes on restore.
        const probe = await Channel.apiRestoreChannel(siteOneUrl, probeChannel.id);
        if (probe.status !== 400 || probe.error?.id !== MISSING_REQUIRED_ERROR_ID) {
            throw new Error('server lacks #40252');
        }

        await reloadApp();
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    afterAll(async () => {
        let cleanupError: unknown;
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [FIELD_NAME]);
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

    it('should ask for required attributes before converting a channel to private and store them', async () => {
        // # Open team B's Off-Topic and choose Convert to private channel.
        await switchToTeam(teamB.id);
        await ChannelScreen.open(channelsCategory, teamBOffTopic.name);
        await openChannelSettings();
        await ChannelSettingsScreen.tapConvertPrivateOption();

        // * The required attributes screen asks for the missing value, with confirm disabled.
        await ChannelRequiredAttributesScreen.toBeVisible();
        await waitFor(ChannelAttributeForm.getNotSet(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelRequiredAttributesScreen.expectConfirmEnabled(false);

        // # Pick a value; confirm is enabled.
        await ChannelAttributeForm.openEditor(FIELD_NAME);
        await ChannelAttributeForm.selectOption(FIELD_NAME, OPTION_IDS.high);
        await waitFor(ChannelAttributeForm.getChipValue(FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);
        await ChannelRequiredAttributesScreen.expectConfirmEnabled(true);

        // # Set and convert.
        await ChannelRequiredAttributesScreen.confirmButton.tap();

        // * The usual success alert appears over Channel Settings.
        const nowPrivateTitle = Alert.channelNowPrivateTitle(teamBOffTopic.display_name);
        await waitFor(nowPrivateTitle).toExist().withTimeout(timeouts.TEN_SEC);
        await Alert.okButton.tap();
        await waitFor(nowPrivateTitle).not.toExist().withTimeout(timeouts.TEN_SEC);
        await ChannelSettingsScreen.toBeVisible();

        // * The channel is private and holds the value.
        const channel = await getChannelOrThrow(teamBOffTopic.id);
        if (channel.type !== 'P') {
            throw new Error(`Expected ${teamBOffTopic.name} to be private, got type ${channel.type}`);
        }
        await assertStoredValue(teamBOffTopic.id, channelFieldId, OPTION_IDS.high);

        await ChannelSettingsScreen.close();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('should keep the plain confirmation when the channel already has its value', async () => {
        // # As the user, create a public channel in team B that already holds the value.
        await User.apiLogin(siteOneUrl, testUser);
        const {channel: valuedChannel, error} = await Channel.apiCreateChannel(siteOneUrl, {
            teamId: teamB.id,
            prefix: 'valued',
            propertyValues: [{field_id: channelFieldId, value: OPTION_IDS.low}],
        });
        await User.apiAdminLogin(siteOneUrl);
        if (!valuedChannel) {
            throw new Error(`Failed to create a channel with its value: ${JSON.stringify(error)}`);
        }

        // # Convert it on mobile.
        await switchToTeam(teamB.id);
        await ChannelScreen.open(channelsCategory, valuedChannel.name);
        await openChannelSettings();
        await ChannelSettingsScreen.convertToPrivateChannel(valuedChannel.display_name, {confirm: true});

        // * No required attributes screen, and the channel is private.
        await expect(ChannelRequiredAttributesScreen.screen).not.toExist();
        const channel = await getChannelOrThrow(valuedChannel.id);
        if (channel.type !== 'P') {
            throw new Error(`Expected ${valuedChannel.name} to be private, got type ${channel.type}`);
        }

        await ChannelSettingsScreen.close();
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('should ask for required attributes before unarchiving a channel and store them', async () => {
        // # Open the archived channel in team A and choose Unarchive Channel.
        await switchToTeam(teamA.id);
        await openArchivedChannel(archivedChannel.name, archivedSentinel.sentinel, archivedSentinel.postId);
        await openChannelSettings();
        await ChannelSettingsScreen.tapUnarchiveOption();

        // * The required attributes screen asks for the missing value.
        await ChannelRequiredAttributesScreen.toBeVisible();
        await waitFor(ChannelAttributeForm.getNotSet(FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await ChannelRequiredAttributesScreen.expectConfirmEnabled(false);

        // # Pick a value and unarchive.
        await ChannelAttributeForm.openEditor(FIELD_NAME);
        await ChannelAttributeForm.selectOption(FIELD_NAME, OPTION_IDS.low);
        await waitFor(ChannelAttributeForm.getChipValue(FIELD_NAME)).toHaveText('LOW').withTimeout(timeouts.TEN_SEC);
        await ChannelRequiredAttributesScreen.confirmButton.tap();

        // * The app lands on Channel Info, as unarchiving from Channel Settings does.
        await waitForElementToNotExist(ChannelRequiredAttributesScreen.screen, timeouts.TEN_SEC);
        await waitForElementToNotExist(ChannelSettingsScreen.channelSettingsScreen, timeouts.TEN_SEC);
        await ChannelInfoScreen.toBeVisible();
        await ChannelInfoScreen.close();

        // * The channel is active, holds the value, and the post draft is back.
        const channel = await getChannelOrThrow(archivedChannel.id);
        if (channel.delete_at !== 0) {
            throw new Error(`Expected ${archivedChannel.name} to be unarchived, got delete_at ${channel.delete_at}`);
        }
        await assertStoredValue(archivedChannel.id, channelFieldId, OPTION_IDS.low);

        await waitFor(ChannelScreen.channelScreen).toExist().withTimeout(timeouts.TEN_SEC);
        await wait(timeouts.FOUR_SEC);
        if (isAndroid()) {
            await waitFor(ChannelScreen.postDraft).toExist().withTimeout(timeouts.TWENTY_SEC);
        } else {
            await expect(ChannelScreen.postDraft).toBeVisible();
        }

        await closeArchivedChannel();
    });

    it('should refuse an API privacy change and restore without the required values', async () => {
        // * A privacy change without values is refused, and the channel stays public.
        expectRefused(await Channel.apiUpdateChannelPrivacy(siteOneUrl, teamCOffTopic.id, 'P'), 'the privacy change');
        const offTopic = await getChannelOrThrow(teamCOffTopic.id);
        if (offTopic.type !== 'O') {
            throw new Error(`Expected ${teamCOffTopic.name} to stay public, got type ${offTopic.type}`);
        }

        // * A restore without values is refused, and the channel stays archived.
        expectRefused(await Channel.apiRestoreChannel(siteOneUrl, probeChannel.id), 'the restore');
        const probe = await getChannelOrThrow(probeChannel.id);
        if (!probe.delete_at) {
            throw new Error(`Expected ${probeChannel.name} to stay archived`);
        }
    });
});
