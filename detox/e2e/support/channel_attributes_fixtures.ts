// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Channel, Properties, Team, User} from '@support/server_api';
import client from '@support/server_api/client';
import {ChannelListScreen, ChannelScreen} from '@support/ui/screen';
import {getRandomId, reloadApp, timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

// Option IDs for the test attribute field. Server requires exactly 26 alphanumeric characters
// (model.IsValidId).
const ATTR_OPTION_IDS = {
    high: 'attroptionhigh000000000000',
    medium: 'attroptionmedium0000000000',
    low: 'attroptionlow0000000000000',
} as const;

export const TEST_FIELD_OPTIONS = [
    {id: ATTR_OPTION_IDS.high, name: 'HIGH', color: '#FF0000', rank: 1},
    {id: ATTR_OPTION_IDS.medium, name: 'MEDIUM', color: '#FFA500', rank: 2},
    {id: ATTR_OPTION_IDS.low, name: 'LOW', color: '#00AA00', rank: 3},
];

export const SECOND_FIELD_OPTIONS = [
    {id: 'attropt2high00000000000000', name: 'HIGH2', color: '#CC0000', rank: 1},
];

/**
 * Field names unique to one suite run. Attribute fields are server-wide, so a fixed name would
 * let a cleanup in one run delete fields another run is still using.
 */
export const makeChannelAttributeFieldNames = (suffix = getRandomId(6)) => {
    const names = {
        TEST_FIELD_NAME: `sensitivity_${suffix}`,

        // Second field for multi-chip tests (2 fields = MAX_VISIBLE_CHIPS boundary; no overflow).
        SECOND_FIELD_NAME: `classification2_${suffix}`,
        BANNER_MULTI_FIELD_NAME: `banner_multi_${suffix}`,
        BANNER_SELECT_FIELD_NAME: `banner_select_${suffix}`,
        BANNER_TEXT_FIELD_NAME: `banner_text_${suffix}`,

        // One multiselect attribute whose values each render as a chip and can exceed MAX_VISIBLE_CHIP_VALUES.
        MULTI_VALUE_FIELD_NAME: `multi_value_header_${suffix}`,
    };
    return {...names, ALL_TEST_FIELD_NAMES: Object.values(names)};
};

// Resolve a required option by name. Throws clearly if the option was not created rather than
// silently passing an undefined value that the server rejects with an opaque 400.
export function requireOption(optionIdsByName: Record<string, string | undefined>, name: string): string {
    const id = optionIdsByName[name];
    if (!id) {
        const available = Object.keys(optionIdsByName).join(', ');
        throw new Error(`Channel attributes test: option "${name}" not found. Available: [${available}]`);
    }
    return id;
}

// Navigate into a public channel by name from the channel list sidebar.
export async function openChannel(channelName: string) {
    await waitFor(ChannelListScreen.headerTeamDisplayName).toExist().withTimeout(timeouts.TEN_SEC * 3);
    await wait(timeouts.TWO_SEC);
    await ChannelScreen.open('channels', channelName);
}

const ATTRIBUTE_RENDER_ATTEMPTS = 3;

/**
 * Run the navigation and assertions against a freshly reloaded app, retrying the whole cycle.
 *
 * The app reads the client config once at start and keeps its own copy, so a reload that races
 * a config change can bring the app up with the old flag value; only another reload clears that.
 */
export async function assertOnReloadedApp(steps: () => Promise<void>) {
    let lastError: unknown;

    /* eslint-disable no-await-in-loop -- each attempt reloads the app the previous one left behind */
    for (let attempt = 1; attempt <= ATTRIBUTE_RENDER_ATTEMPTS; attempt++) {
        try {
            await reloadApp();
            await ChannelListScreen.toBeVisible();
            await steps();
            return;
        } catch (error) {
            lastError = error;
        }
    }
    /* eslint-enable no-await-in-loop */

    throw lastError;
}

/**
 * Restore an archived channel without giving its required attributes a value.
 *
 * A person who restores a channel must first supply a value for every required attribute they can set, and the server
 * refuses the restore otherwise (api.channel.create_channel.missing_required_attributes.app_error). The sysadmin can set
 * every attribute, so restoring as the sysadmin is refused. A team admin who is not a member of the channel can restore
 * it but cannot set a member-tier value, so the server skips those attributes. Fields must be member-tier.
 *
 * The shared API client is logged in as the restorer for the restore, then as the sysadmin again.
 */
async function restoreChannelWithoutRequiredValues(baseUrl: string, channelId: string) {
    const channelResult = await client.get(`${baseUrl}/api/v4/channels/${channelId}`);
    const teamId: string = channelResult.data.team_id;

    const {user: restorer, error: createError} = await User.apiCreateUser(baseUrl, {prefix: 'restorer'});
    if (createError) {
        throw new Error(`Failed to create the restoring user: ${JSON.stringify(createError)}`);
    }
    const addResult = await Team.apiAddUserToTeam(baseUrl, restorer.id, teamId);
    if (addResult.error) {
        throw new Error(`Failed to add the restoring user to team ${teamId}: ${JSON.stringify(addResult.error)}`);
    }
    const rolesResult = await Team.apiUpdateTeamMemberSchemeRoles(baseUrl, teamId, restorer.id, true);
    if (rolesResult.error) {
        throw new Error(`Failed to make the restoring user a team admin: ${JSON.stringify(rolesResult.error)}`);
    }

    const loginResult = await User.apiLogin(baseUrl, restorer);
    if (loginResult.error) {
        throw new Error(`Failed to log in as the restoring user: ${JSON.stringify(loginResult.error)}`);
    }
    let restoreResult;
    let adminLoginError: unknown;
    try {
        restoreResult = await Channel.apiRestoreChannel(baseUrl, channelId);
    } finally {
        // The rest of the spec's setup talks to the server as the sysadmin.
        // apiLogin reports failure as {error}; it does not throw.
        const adminLogin = await User.apiAdminLogin(baseUrl);
        if (adminLogin?.error) {
            adminLoginError = adminLogin.error;
        }
    }
    if (adminLoginError) {
        const restoreNote = restoreResult?.error ? `; restore also failed: ${JSON.stringify(restoreResult.error)}` : '';
        throw new Error(`Failed to restore the sysadmin session: ${JSON.stringify(adminLoginError)}${restoreNote}`);
    }
    return restoreResult;
}

/**
 * Run `fn` while `channelId` is archived so server-side required-attribute backfills skip it,
 * then restore the channel so callers can verify an existing channel missing a required value.
 */
export async function withArchivedChannel<T>(baseUrl: string, channelId: string, fn: () => Promise<T>): Promise<T> {
    const archiveResult = await Channel.apiDeleteChannel(baseUrl, channelId);
    if (archiveResult.error) {
        throw new Error(`Failed to archive channel ${channelId}: ${JSON.stringify(archiveResult.error)}`);
    }

    let fnError: unknown;
    let result!: T;
    try {
        result = await fn();
    } catch (error) {
        fnError = error;
    }

    let restoreResult: {error?: unknown} | undefined;
    let restoreError: unknown;
    try {
        restoreResult = await restoreChannelWithoutRequiredValues(baseUrl, channelId);
    } catch (error) {
        restoreError = error;
    }
    if (fnError) {
        let restoreFailure = '';
        if (restoreError) {
            restoreFailure = String(restoreError);
        } else if (restoreResult?.error) {
            restoreFailure = JSON.stringify(restoreResult.error);
        }
        if (restoreFailure) {
            throw new Error(`Failed after archiving channel ${channelId} (${String(fnError)}); restore also failed: ${restoreFailure}`);
        }
        throw fnError;
    }
    if (restoreError) {
        throw restoreError;
    }
    if (restoreResult?.error) {
        throw new Error(`Failed to restore channel ${channelId}: ${JSON.stringify(restoreResult.error)}`);
    }

    return result;
}

/**
 * Create a required channel attribute field and leave it without a value on an existing channel.
 *
 * Archiving the channel keeps the server's required-attribute backfill from filling it, and the restore goes through
 * restoreChannelWithoutRequiredValues, which only skips member-tier fields. The field is therefore created member-tier,
 * then moved to `tier`. The server accepts that move only to a tier channel creators can fill ('admin'); 'sysadmin' and
 * 'none' cannot be required.
 */
export async function setupRequiredFieldLeftUnset(
    baseUrl: string,
    channelId: string,
    field: Omit<Parameters<typeof Properties.apiSetupChannelAttributeField>[1], 'permissionValues' | 'required'>,
    tier: 'admin' | 'member' = 'admin',
) {
    const result = await withArchivedChannel(baseUrl, channelId, () => Properties.apiSetupChannelAttributeField(baseUrl, {
        ...field,
        permissionValues: 'member',
        required: true,
    }));
    if (tier !== 'member') {
        await Properties.apiSetChannelAttributeFieldValueWriteTier(baseUrl, result.channelFieldId, tier);
    }
    return result;
}
