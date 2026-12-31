// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {updateDmGmDisplayName} from '@actions/local/channel';
import {reconcilePersistenceFlag} from '@actions/local/ephemeral_mode/wipe';
import {invalidateRedactionGlobally, RedactionInvalidationReason} from '@actions/local/redaction';
import {storeConfig} from '@actions/local/systems';
import {fetchCategories} from '@actions/remote/category';
import {fetchAccessControlAttributeFields} from '@actions/remote/classification';
import {fetchPostsForChannel} from '@actions/remote/post';
import {applyPersistenceModeChange} from '@actions/remote/refresh';
import {invalidateRedactionForCurrentUser} from '@actions/websocket/access_control';
import {License} from '@constants';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import {POST_ATTRIBUTE_OBJECT_TYPE} from '@constants/post_attributes';
import DatabaseManager from '@database/manager';
import SessionAttributesManager from '@managers/session_attributes_manager';
import {getEnabledAccessControlObjectTypes} from '@queries/servers/properties';
import {getConfig, getCurrentChannelId, getCurrentTeamId, getLicense} from '@queries/servers/system';
import DmGmAccessStore from '@store/dm_gm_access_store';
import EphemeralStore from '@store/ephemeral_store';
import RenderPermissionsStore from '@store/render_permissions_store';
import {getFullErrorMessage} from '@utils/errors';
import {isMinimumLicenseTier} from '@utils/helpers';
import {logError} from '@utils/log';

// The access_control fields are cached for an hour, so a flag or licence change that turns one of
// their object types on or off refetches them for that server, whether it is on screen or not. Turning
// post attributes on also refetches the current channel's newest page, since the posts already stored
// carry no values and a since fetch never brings them; other channels fetch theirs on their next visit.
async function syncAccessControlTypes(serverUrl: string, prevTypes: PropertyFieldObjectType[], nextTypes: PropertyFieldObjectType[]) {
    if (prevTypes.join(',') === nextTypes.join(',')) {
        return;
    }
    fetchAccessControlAttributeFields(serverUrl, true);

    if (!prevTypes.includes(POST_ATTRIBUTE_OBJECT_TYPE) && nextTypes.includes(POST_ATTRIBUTE_OBJECT_TYPE)) {
        EphemeralStore.clearPostAttributeValuesSynced(serverUrl);
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const currentChannelId = await getCurrentChannelId(database);
        if (currentChannelId) {
            fetchPostsForChannel(serverUrl, currentChannelId);
        }
    }
}

export async function handleLicenseChangedEvent(serverUrl: string, msg: WebSocketMessage): Promise<void> {
    try {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);

        const license = msg.data.license;
        const systems: IdValue[] = [{id: SYSTEM_IDENTIFIERS.LICENSE, value: JSON.stringify(license)}];

        const prevLicense = await getLicense(database);
        const prevAccessControlTypes = await getEnabledAccessControlObjectTypes(database);
        await operator.handleSystem({systems, prepareRecordsOnly: false});
        await syncAccessControlTypes(serverUrl, prevAccessControlTypes, await getEnabledAccessControlObjectTypes(database));

        if (license?.LockTeammateNameDisplay && (prevLicense?.LockTeammateNameDisplay !== license.LockTeammateNameDisplay)) {
            updateDmGmDisplayName(serverUrl);
        }

        const prevSessionAttributes = prevLicense?.SkuShortName === License.SKU_SHORT_NAME.EnterpriseAdvanced;
        const newSessionAttributes = license?.SkuShortName === License.SKU_SHORT_NAME.EnterpriseAdvanced;
        if (newSessionAttributes !== prevSessionAttributes) {
            if (newSessionAttributes) {
                await SessionAttributesManager.refreshManifest(serverUrl);
            } else {
                SessionAttributesManager.removeServer(serverUrl);
            }
        }

        // The ABAC engine refuses to evaluate below Enterprise Advanced and every fail-closed decision
        // becomes a deny, so crossing that tier flips file access without any policy event. Raised after
        // the manifest refresh so the refetch already carries the session attributes the tier enables.
        const wasAbacLicensed = isMinimumLicenseTier(prevLicense, License.SKU_SHORT_NAME.EnterpriseAdvanced);
        const isAbacLicensed = isMinimumLicenseTier(license, License.SKU_SHORT_NAME.EnterpriseAdvanced);
        if (wasAbacLicensed !== isAbacLicensed) {
            invalidateRedactionForCurrentUser(serverUrl, RedactionInvalidationReason.LicenseChanged);
        }
    } catch {
        // do nothing
    }
}

export async function handleConfigChangedEvent(serverUrl: string, msg: WebSocketMessage): Promise<void> {
    try {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const config = msg.data.config;
        const prevConfig = await getConfig(database);
        const prevAccessControlTypes = await getEnabledAccessControlObjectTypes(database);
        await storeConfig(serverUrl, config);
        const nextAccessControlTypes = await getEnabledAccessControlObjectTypes(database);
        if (config?.LockTeammateNameDisplay && (prevConfig?.LockTeammateNameDisplay !== config.LockTeammateNameDisplay)) {
            updateDmGmDisplayName(serverUrl);
        }

        const prevManagedSetting = prevConfig?.EnableManagedChannelCategories;
        const newManagedSetting = config?.EnableManagedChannelCategories;
        if (newManagedSetting !== prevManagedSetting) {
            EphemeralStore.clearManagedCategoryPropertyIds(serverUrl);
            const currentTeamId = await getCurrentTeamId(database);
            if (currentTeamId) {
                await fetchCategories(serverUrl, currentTeamId, true);
            }
        }

        // Either transition invalidates everything cached. Turning ABAC on must not trust decisions
        // made before it was enforced. Turning it off leaves cached denials whose file rows are gone
        // and that no since-fetch re-delivers; raising the epoch lets them be re-checked. The trigger
        // path is gated on enforcement, so the off transition raises the epoch directly. Both read
        // the config stored above.
        const abacWasEnforced = prevConfig?.FeatureFlagPermissionPolicies === 'true' && prevConfig?.EnableAttributeBasedAccessControl === 'true';
        const abacIsEnforced = config?.FeatureFlagPermissionPolicies === 'true' && config?.EnableAttributeBasedAccessControl === 'true';
        if (abacIsEnforced && !abacWasEnforced) {
            invalidateRedactionForCurrentUser(serverUrl, RedactionInvalidationReason.ConfigChanged);
        } else if (abacWasEnforced && !abacIsEnforced) {
            await invalidateRedactionGlobally(serverUrl, RedactionInvalidationReason.ConfigChanged);
        }

        // The flag turns enforcement of the channel access actions on or off without any policy event, so
        // decisions cached under the previous setting are revalidated. Channels hidden by a read policy
        // come back with the next sync.
        if (prevConfig?.FeatureFlagChannelPermissionActions !== config?.FeatureFlagChannelPermissionActions) {
            RenderPermissionsStore.expireServer(serverUrl);
            DmGmAccessStore.expireServer(serverUrl);
        }

        // Run last: a flag transition can wipe and recreate the server DB, invalidating
        // the `database` reference captured above.
        const needsModeChange = await reconcilePersistenceFlag(serverUrl, config);
        if (needsModeChange) {
            const {error: modeChangeError} = await applyPersistenceModeChange(serverUrl);
            if (modeChangeError) {
                logError('handleConfigChangedEvent', getFullErrorMessage(modeChangeError));
            }
        }

        // After the mode change, which can recreate the database the fetches write to.
        await syncAccessControlTypes(serverUrl, prevAccessControlTypes, nextAccessControlTypes);

        const prevSessionAttributes = prevConfig?.FeatureFlagSessionAttributes === 'true';
        const newSessionAttributes = config?.FeatureFlagSessionAttributes === 'true';
        if (newSessionAttributes !== prevSessionAttributes) {
            if (newSessionAttributes) {
                await SessionAttributesManager.refreshManifest(serverUrl);
            } else {
                SessionAttributesManager.removeServer(serverUrl);
            }

            // Session attributes are part of the ABAC subject, so sending them or not can flip decisions.
            invalidateRedactionForCurrentUser(serverUrl, RedactionInvalidationReason.SessionAttributes);
        }
    } catch {
        // do nothing
    }
}

