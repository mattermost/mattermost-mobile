// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {withArchivedChannel} from '@support/channel_attributes_fixtures';
import {setChannelAttributesRequired} from '@support/channel_attributes_test_helper';
import {Channel, Properties, Team, User} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {hasChannelAttributes, serverOneUrl, siteOneUrl} from '@support/test_config';
import {ChannelInfoAttributes} from '@support/ui/component';
import {ChannelInfoScreen, ChannelListScreen, ChannelScreen, HomeScreen, LoginScreen, ServerScreen} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts, wait} from '@support/utils';
import {expect, waitFor} from 'detox';

jest.setTimeout(timeouts.ONE_MIN * 30);

// Server model.IsValidId requires exactly 26 alphanumeric characters.
const OPTION_IDS = {
    low: 'editlow00000000000000000000'.slice(0, 26),
    medium: 'editmedium000000000000000000'.slice(0, 26),
    high: 'edithigh0000000000000000000'.slice(0, 26),
} as const;

// Rank ascends with sensitivity: raise_only allows low -> high, refuses high -> low.
const FIELD_OPTIONS = [
    {id: OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 1},
    {id: OPTION_IDS.medium, name: 'MEDIUM', color: '#FFA500', rank: 2},
    {id: OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 3},
];

// Shared servers only allow optional fields named <name>_<6 hex> (see server_api/pool_guard.ts).
const FIELD_SUFFIX = getRandomId(6);

const DISPLAY_ACTIONS = ['display_label_info', 'display_label_header'];

async function openChannel(channelName: string) {
    await waitFor(ChannelListScreen.headerTeamDisplayName).toExist().withTimeout(timeouts.TEN_SEC * 3);
    await wait(timeouts.TWO_SEC);
    await ChannelScreen.open('channels', channelName);
}

(hasChannelAttributes ? describe : describe.skip)('Channel Attributes - Member view (read-only)', () => {
    const serverOneDisplayName = 'Server 1';
    let adminUser: any;
    let memberUser: any;
    let testTeam: any;
    let testChannel: any = null;

    const MEMBER_FIELD_NAME = `memberfield_${FIELD_SUFFIX}`;

    beforeAll(async () => {
        requireMutationServer('channel_attributes_editing_member_view');

        await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [MEMBER_FIELD_NAME]);
        await assertServerBaseline(siteOneUrl, ['FeatureFlags.ChannelAttributes']);
        await setChannelAttributesRequired(siteOneUrl, true);

        const {team} = await Team.apiCreateTeam(siteOneUrl, {prefix: 'mteam'});
        testTeam = team;

        const {user: admin} = await User.apiCreateUser(siteOneUrl, {prefix: 'admin'});
        adminUser = admin;
        const {user: member} = await User.apiCreateUser(siteOneUrl, {prefix: 'member'});
        memberUser = member;

        await Team.apiAddUserToTeam(siteOneUrl, adminUser.id, testTeam.id);
        await Team.apiAddUserToTeam(siteOneUrl, memberUser.id, testTeam.id);

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(memberUser);
    });

    afterAll(async () => {
        let cleanupError: unknown;
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [MEMBER_FIELD_NAME]);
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
            if (result.error && result.error.id !== 'api.channel.delete_channel.deleted.app_error') {
                cleanupError = new Error(`Failed to delete test channel: ${JSON.stringify(result.error)}`);
            }
            testChannel = null;
        }
        try {
            await Properties.apiCleanupChannelAttributeFields(siteOneUrl, [MEMBER_FIELD_NAME]);
        } catch (error) {
            cleanupError ??= error;
        }

        if (cleanupError) {
            throw cleanupError;
        }
    });

    it('MM-T6326_1 - should show a valued attribute to a regular member but without an edit affordance', async () => {
        const {channelFieldId} = await Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: MEMBER_FIELD_NAME,
            options: FIELD_OPTIONS,
            actions: DISPLAY_ACTIONS,
            permissionValues: 'admin',
            required: false,
        });

        const {channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id, prefix: 'channel'});
        if (!channel) {
            throw new Error('MM-T6326_1 failed to create its channel');
        }
        testChannel = channel;

        await Channel.apiAddUserToChannel(siteOneUrl, adminUser.id, channel.id);
        await Channel.apiUpdateChannelMemberSchemeRoles(siteOneUrl, adminUser.id, channel.id, true);
        await Channel.apiAddUserToChannel(siteOneUrl, memberUser.id, channel.id);

        await Properties.apiSetChannelAttributeValue(siteOneUrl, channel.id, channelFieldId, OPTION_IDS.medium);

        await reloadApp();
        await ChannelListScreen.toBeVisible();
        await openChannel(channel.name);
        await ChannelInfoScreen.open();

        // * The row is visible — members see valued attributes.
        await ChannelInfoAttributes.toBeVisible();
        await waitFor(ChannelInfoAttributes.getChipValue(MEMBER_FIELD_NAME)).toHaveText('MEDIUM').withTimeout(timeouts.TEN_SEC);

        // * No edit affordance — this admin-tier field excludes regular members.
        await expect(ChannelInfoAttributes.getEditableRow(MEMBER_FIELD_NAME)).not.toExist();

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T6326_2 - should hide an admin-tier required-unset attribute from a regular member', async () => {
        const {channel} = await Channel.apiCreateChannel(siteOneUrl, {teamId: testTeam.id, prefix: 'channel'});
        if (!channel) {
            throw new Error('MM-T6326_2 failed to create its channel');
        }
        testChannel = channel;
        await Channel.apiAddUserToChannel(siteOneUrl, memberUser.id, channel.id);

        await withArchivedChannel(siteOneUrl, channel.id, () => Properties.apiSetupChannelAttributeField(siteOneUrl, {
            fieldName: MEMBER_FIELD_NAME,
            options: FIELD_OPTIONS,
            actions: DISPLAY_ACTIONS,
            permissionValues: 'admin',
            required: true,
        }));

        await reloadApp();
        await ChannelListScreen.toBeVisible();
        await openChannel(channel.name);
        await ChannelInfoScreen.open();

        // * The whole section is absent for a member who cannot fill the attribute.
        await ChannelInfoAttributes.toNotBeVisible();

        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
