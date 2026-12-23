// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {setChannelAttributesRequired} from '@support/channel_attributes_test_helper';
import {Channel, Post, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelAttributeForm} from '@support/ui/component';
import {
    ChannelListScreen,
    ChannelScreen,
    ConvertGmToChannelScreen,
    CreateOrEditChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts} from '@support/utils';
import {waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

const MISSING_REQUIRED_ERROR_ID = 'api.channel.create_channel.missing_required_attributes.app_error';

// Server model.IsValidId requires exactly 26 alphanumeric characters.
const ADMIN_OPTION_IDS = {
    low: 'gmconvadminlow000000000000'.slice(0, 26),
    high: 'gmconvadminhigh00000000000'.slice(0, 26),
} as const;

const CREATOR_OPTION_IDS = {
    red: 'gmconvcreatorred0000000000'.slice(0, 26),
    blue: 'gmconvcreatorblue000000000'.slice(0, 26),
} as const;

const ADMIN_FIELD_OPTIONS = [
    {id: ADMIN_OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: ADMIN_OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 2},
];

const CREATOR_FIELD_OPTIONS = [
    {id: CREATOR_OPTION_IDS.red, name: 'RED', color: '#FF0000', rank: 1},
    {id: CREATOR_OPTION_IDS.blue, name: 'BLUE', color: '#0000FF', rank: 2},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const ADMIN_FIELD_NAME = `gmadmin_${getRandomId(6)}`;
const CREATOR_FIELD_NAME = `gmcreator_${getRandomId(6)}`;
const ALL_FIELD_NAMES = [ADMIN_FIELD_NAME, CREATOR_FIELD_NAME];

const directMessagesCategory = 'direct_messages';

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

async function assertStoredValue(channelId: string, fieldId: string, fieldName: string, expected: string) {
    const stored = await Properties.apiGetChannelAttributeValue(siteOneUrl, channelId, fieldId);
    if (stored !== expected) {
        throw new Error(`Expected the server to hold "${expected}" for ${fieldName}, got ${JSON.stringify(stored)}`);
    }
}

async function createGroupMessage(userIds: string[]) {
    const {channel, error} = await Channel.apiCreateGroupChannel(siteOneUrl, userIds);
    if (!channel?.id) {
        throw new Error(`Failed to create a group message: ${JSON.stringify(error)}`);
    }

    // A post makes the group message land in the sidebar.
    await Post.apiCreatePost(siteOneUrl, {channelId: channel.id, message: `GM message ${getRandomId()}`});
    return channel;
}

// Required attributes are server-wide, so this spec runs alone on the mutation server.
// Skipped below v12.0, where FeatureFlagChannelAttributes does not exist.
(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Required values when converting a group message and creator-level fields', () => {
    const serverOneDisplayName = 'Server 1';
    let testUser: any;
    let otherUser1: any;
    let otherUser2: any;
    let otherUser3: any;
    let testTeam: any;
    let conversionGroupMessage: any;
    let probeGroupMessage: any;
    let adminFieldId: string;
    let creatorFieldId: string;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_gm_conversion');

        // An interrupted run may have left required fields behind.
        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, ALL_FIELD_NAMES);
        await assertServerBaseline(siteOneUrl, ['FeatureFlags.ChannelAttributes']);
        await setChannelAttributesRequired(siteOneUrl, true);

        // # A team with the test user and three more users. The third keeps the probe group
        // # message apart from the one converted on mobile: creating a group message is idempotent.
        ({team: testTeam} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'team'}));
        ({user: testUser} = await User.apiCreateUser(siteOneUrl, {prefix: 'user'}));
        ({user: otherUser1} = await User.apiCreateUser(siteOneUrl, {prefix: 'gmone'}));
        ({user: otherUser2} = await User.apiCreateUser(siteOneUrl, {prefix: 'gmtwo'}));
        ({user: otherUser3} = await User.apiCreateUser(siteOneUrl, {prefix: 'gmthree'}));
        for (const user of [testUser, otherUser1, otherUser2, otherUser3]) {
            // eslint-disable-next-line no-await-in-loop
            await Team.apiAddUserToTeam(siteOneUrl, user.id, testTeam.id);
        }

        // # A required admin-tier select and a required creator-tier select.
        ({channelFieldId: adminFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: ADMIN_FIELD_NAME,
            fieldType: 'select',
            options: ADMIN_FIELD_OPTIONS,
            permissionValues: 'admin',
            required: true,
        }));
        ({channelFieldId: creatorFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: CREATOR_FIELD_NAME,
            fieldType: 'select',
            options: CREATOR_FIELD_OPTIONS,
            permissionValues: 'creator',
            required: true,
        }));

        // # Group messages created after the fields, so no backfill gave them values.
        conversionGroupMessage = await createGroupMessage([testUser.id, otherUser1.id, otherUser2.id]);
        probeGroupMessage = await createGroupMessage([testUser.id, otherUser1.id, otherUser3.id]);

        // * Precondition: the server enforces required attributes on group message conversion.
        await User.apiLogin(siteOneUrl, testUser);
        const probe = await Channel.apiConvertGroupMessageToChannel(siteOneUrl, probeGroupMessage.id, testTeam.id, 'GM probe', `gmprobe${getRandomId(6)}`);
        await User.apiAdminLogin(siteOneUrl);
        if (probe.status !== 400 || probe.error?.id !== MISSING_REQUIRED_ERROR_ID) {
            throw new Error('server lacks #40252');
        }

        // The app caches attribute fields, so reload to pick up the new ones.
        await reloadApp();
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

        // Deleting the team takes its channels, including converted group messages, with it.
        if (testTeam) {
            const result = await Team.apiDeleteTeam(siteOneUrl, testTeam.id);
            if (result.error) {
                cleanupError ??= new Error(`Failed to delete team: ${JSON.stringify(result.error)}`);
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

    it('should ask for required attributes before converting a group message and store them', async () => {
        // # Open a group message and choose Convert to a Private Channel.
        const groupMessage = conversionGroupMessage;
        await ChannelScreen.open(directMessagesCategory, groupMessage.name);
        await ConvertGmToChannelScreen.open();

        // * Both required attributes are asked for.
        await waitFor(ChannelAttributeForm.getNotSet(ADMIN_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await waitFor(ChannelAttributeForm.getNotSet(CREATOR_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Type a name; with the required values still missing, Convert does nothing yet.
        const displayName = `gmconverted${getRandomId(6)}`;
        await ConvertGmToChannelScreen.nameInput.replaceText(displayName);
        await ConvertGmToChannelScreen.expectConvertBlocked(async () => (await getChannelOrThrow(groupMessage.id)).type);

        // # Pick both values.
        await ChannelAttributeForm.openEditor(ADMIN_FIELD_NAME);
        await ChannelAttributeForm.selectOption(ADMIN_FIELD_NAME, ADMIN_OPTION_IDS.high);
        await waitFor(ChannelAttributeForm.getChipValue(ADMIN_FIELD_NAME)).toHaveText('HIGH').withTimeout(timeouts.TEN_SEC);
        await ChannelAttributeForm.openEditor(CREATOR_FIELD_NAME);
        await ChannelAttributeForm.selectOption(CREATOR_FIELD_NAME, CREATOR_OPTION_IDS.blue);
        await waitFor(ChannelAttributeForm.getChipValue(CREATOR_FIELD_NAME)).toHaveText('BLUE').withTimeout(timeouts.TEN_SEC);

        // # Convert.
        await ConvertGmToChannelScreen.convertButton.tap();

        // * The new channel opens.
        await ChannelScreen.dismissScheduledPostTooltip();
        await waitFor(ChannelScreen.channelScreen).toExist().withTimeout(timeouts.HALF_MIN);

        // * The group message is now a private channel holding both values.
        const channel = await getChannelOrThrow(groupMessage.id);
        if (channel.type !== 'P') {
            throw new Error(`Expected the group message to be private, got type ${channel.type}`);
        }
        await assertStoredValue(groupMessage.id, adminFieldId, ADMIN_FIELD_NAME, ADMIN_OPTION_IDS.high);
        await assertStoredValue(groupMessage.id, creatorFieldId, CREATOR_FIELD_NAME, CREATOR_OPTION_IDS.blue);

        await ChannelScreen.back();
    });

    it('should refuse an API group message conversion without the required values', async () => {
        // * A conversion without values is refused, and the group message stays a group message.
        await User.apiLogin(siteOneUrl, testUser);
        const result = await Channel.apiConvertGroupMessageToChannel(siteOneUrl, probeGroupMessage.id, testTeam.id, 'GM refused', `gmrefused${getRandomId(6)}`);
        await User.apiAdminLogin(siteOneUrl);
        expectRefused(result, 'the group message conversion');

        const groupMessage = await getChannelOrThrow(probeGroupMessage.id);
        if (groupMessage.type !== 'G') {
            throw new Error(`Expected the group message to stay type G, got type ${groupMessage.type}`);
        }
    });

    it('should show a creator-level required attribute when creating a channel', async () => {
        // # Open New Channel.
        await CreateOrEditChannelScreen.openCreateChannel();

        // * Both required attributes are offered, including the creator-level one.
        await ChannelAttributeForm.toBeVisible();
        await waitFor(ChannelAttributeForm.getNotSet(CREATOR_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await waitFor(ChannelAttributeForm.getNotSet(ADMIN_FIELD_NAME)).toBeVisible().withTimeout(timeouts.TEN_SEC);

        // # Name the channel, pick both values and create it.
        const displayName = `creatorlevel${getRandomId(6)}`;
        await CreateOrEditChannelScreen.displayNameInput.replaceText(displayName);
        await ChannelAttributeForm.openEditor(CREATOR_FIELD_NAME);
        await ChannelAttributeForm.selectOption(CREATOR_FIELD_NAME, CREATOR_OPTION_IDS.red);
        await waitFor(ChannelAttributeForm.getChipValue(CREATOR_FIELD_NAME)).toHaveText('RED').withTimeout(timeouts.TEN_SEC);
        await ChannelAttributeForm.openEditor(ADMIN_FIELD_NAME);
        await ChannelAttributeForm.selectOption(ADMIN_FIELD_NAME, ADMIN_OPTION_IDS.low);
        await waitFor(ChannelAttributeForm.getChipValue(ADMIN_FIELD_NAME)).toHaveText('LOW').withTimeout(timeouts.TEN_SEC);
        await CreateOrEditChannelScreen.createButton.tap();
        await ChannelScreen.dismissScheduledPostTooltip();
        await waitFor(ChannelScreen.channelScreen).toExist().withTimeout(timeouts.HALF_MIN);

        // * The channel holds both values.
        const {channel} = await Channel.apiGetChannelByName(siteOneUrl, testTeam.id, displayName);
        if (!channel) {
            throw new Error(`Created channel "${displayName}" was not returned by the server`);
        }
        await assertStoredValue(channel.id, creatorFieldId, CREATOR_FIELD_NAME, CREATOR_OPTION_IDS.red);
        await assertStoredValue(channel.id, adminFieldId, ADMIN_FIELD_NAME, ADMIN_OPTION_IDS.low);

        await ChannelScreen.back();
    });
});
