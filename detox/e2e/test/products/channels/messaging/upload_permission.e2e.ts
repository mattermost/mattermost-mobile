// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    assertAbacBaseline,
    convergeDepartment,
    createAbacChannel,
    createChannelMember,
    ensureDepartmentField,
} from '@support/abac_test_helper';
import {
    AccessControl,
    Channel,
    Setup,
    System,
    Team,
    User,
} from '@support/server_api';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {allOrFirstError} from '@support/utils/converge';
import {expect} from 'detox';

const UPLOAD_ACTION = 'upload_file_attachment';

describe('Messaging - Upload Permission (ABAC)', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';

    let testChannel: any;
    let controlChannel: any;
    let testTeam: any;
    let deniedUser: any;
    let allowedUser: any;
    let permissionPolicyId: string | null = null;
    let departmentFieldId = '';

    beforeAll(async () => {
        await User.apiAdminLogin(siteOneUrl);

        // # Require an Enterprise Advanced license: below it the server denies every ABAC decision
        await System.apiRequireLicense(siteOneUrl);
        const {license} = await System.apiGetClientLicense(siteOneUrl);
        if (license?.SkuShortName !== 'advanced') {
            throw new Error(`Upload permission tests need an Enterprise Advanced license, got ${license?.SkuShortName}`);
        }

        // # ABAC, user-managed attributes come from the server baseline; the Department attribute is created when missing
        await assertAbacBaseline(siteOneUrl);
        const department = await ensureDepartmentField(siteOneUrl);
        departmentFieldId = department.id;

        const {team} = await Setup.apiInit(siteOneUrl);
        testTeam = team;

        testChannel = await createAbacChannel(siteOneUrl, team.id, 'abac-upload');
        controlChannel = await createAbacChannel(siteOneUrl, team.id, 'abac-upload-control');

        // # Create the denied and allowed users and add them to team + channel
        deniedUser = await createChannelMember(siteOneUrl, team.id, testChannel.id, 'denied');
        const controlMembership = await Channel.apiAddUserToChannel(siteOneUrl, deniedUser.id, controlChannel.id);
        if (controlMembership.error) {
            throw new Error(`Failed to add the denied user to the control channel: ${JSON.stringify(controlMembership.error)}`);
        }
        allowedUser = await createChannelMember(siteOneUrl, team.id, testChannel.id, 'allowed');

        // # In this channel only, Engineering can upload files and Sales cannot
        const {policy, error: policyError} = await AccessControl.apiCreateChannelPermissionPolicy(
            siteOneUrl,
            testChannel.id,
            [{
                name: 'abac-upload',
                role: 'channel_user',
                actions: ['upload_file_attachment'],
                expression: `user.attributes.${department.name} == "Engineering"`,
            }],
        );
        if (policyError) {
            throw new Error(`Failed to create permission policy: ${JSON.stringify(policyError)}`);
        }
        permissionPolicyId = policy?.id ?? null;

        const {error: activateError} = await AccessControl.apiSetPolicyActive(siteOneUrl, permissionPolicyId as string);
        if (activateError) {
            throw new Error(`Failed to activate permission policy: ${JSON.stringify(activateError)}`);
        }

        // # Set each user's Department and wait until the server itself decides as the policy says
        await allOrFirstError([
            convergeDepartment(siteOneUrl, deniedUser, departmentFieldId, 'Sales', testChannel.id, UPLOAD_ACTION, false, timeouts.TWO_MIN),
            convergeDepartment(siteOneUrl, allowedUser, departmentFieldId, 'Engineering', testChannel.id, UPLOAD_ACTION, true, timeouts.TWO_MIN),
        ]);

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
    });

    afterAll(async () => {
        // # Delete the policy first so a failing UI step cannot leave it active
        if (permissionPolicyId) {
            await AccessControl.apiDeletePermissionPolicy(siteOneUrl, permissionPolicyId);
        }
        if (testTeam?.id) {
            await Team.apiDeleteTeam(siteOneUrl, testTeam.id);
        }
        if (deniedUser?.id) {
            await User.apiDeactivateUser(siteOneUrl, deniedUser.id);
        }
        if (allowedUser?.id) {
            await User.apiDeactivateUser(siteOneUrl, allowedUser.id);
        }
    });

    it('MM-68219_3 - should disable the attachment button only in the channel where the policy denies uploads', async () => {
        // # Log in as the denied user (Department: Sales) and open the channel
        await LoginScreen.login(deniedUser);
        await ChannelListScreen.toBeVisible();
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // * The attachment button is present but disabled
        await waitFor(ChannelScreen.attachmentActionDisabled).
            toExist().
            withTimeout(timeouts.TEN_SEC);
        await expect(ChannelScreen.attachmentAction).not.toExist();

        // * The same user can still upload in a channel without the policy
        await ChannelScreen.back();
        await ChannelScreen.open(channelsCategory, controlChannel.name);
        await waitFor(ChannelScreen.attachmentAction).
            toExist().
            withTimeout(timeouts.TEN_SEC);
        await expect(ChannelScreen.attachmentActionDisabled).not.toExist();

        await ChannelScreen.back();
        await HomeScreen.logout();
    });
});
