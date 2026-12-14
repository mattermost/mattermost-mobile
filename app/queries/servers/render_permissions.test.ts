// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {firstValueFrom} from 'rxjs';

import {RedactionInvalidationReason, invalidateChannelRedaction} from '@actions/local/redaction';
import {fetchRenderPermissions} from '@actions/remote/render_permissions';
import {License} from '@constants';
import {DmGmAction, RenderPermissionAction} from '@constants/access_control';
import {SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import DmGmAccessStore from '@store/dm_gm_access_store';
import RenderPermissionsStore, {RENDER_PERMISSIONS_TTL_MS} from '@store/render_permissions_store';

import {
    isChannelAccessEnforced,
    observeChannelActionDenied,
    observeDmGmReadDeniedEverywhere,
    observeRenderPermission,
    observeShouldFetchRenderPermissions,
} from './render_permissions';

import type ServerDataOperator from '@database/operator/server_data_operator';

const serverUrl = 'render-permissions-queries.test.com';
const channelId = 'channelid1';
const upload = RenderPermissionAction.UploadFileAttachment;
const denied = {[upload]: {allowed: false, evaluated: true}};
let operator: ServerDataOperator;

const flush = () => new Promise(process.nextTick);

describe('render permission observables', () => {
    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
        await operator.handleConfigs({
            configs: [
                {id: 'Version', value: '12.0.0'},
                {id: 'FeatureFlagPermissionPolicies', value: 'true'},
                {id: 'EnableAttributeBasedAccessControl', value: 'true'},
                {id: 'FeatureFlagChannelPermissionActions', value: 'true'},
            ],
            configsToDelete: [],
            prepareRecordsOnly: false,
        });
        const channel = {id: channelId, team_id: 'teamid', total_msg_count: 0} as Channel;
        await operator.handleChannel({channels: [channel], prepareRecordsOnly: false});
        await operator.handleMyChannel({channels: [channel], myChannels: [{id: channelId, channel_id: channelId, msg_count: 0} as ChannelMembership], prepareRecordsOnly: false});
    });

    afterEach(async () => {
        RenderPermissionsStore.removeServer(serverUrl);
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should follow a stored deny and keep it while an invalidation is revalidated', async () => {
        const values: boolean[] = [];
        const subscription = observeRenderPermission(operator.database, serverUrl, channelId, upload, true).subscribe((v) => values.push(v));
        await flush();

        RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 1, decisions: denied}, RENDER_PERMISSIONS_TTL_MS);
        await flush();

        // No flip to the default and back while the new decision is on its way.
        await invalidateChannelRedaction(serverUrl, channelId, RedactionInvalidationReason.ChannelPolicy);
        await flush();

        expect(values).toEqual([true, false]);
        subscription.unsubscribe();
    });

    it('should use the not evaluated value when there is no channel and ABAC is enforced', async () => {
        const values: boolean[] = [];
        const subscription = observeRenderPermission(operator.database, serverUrl, undefined, upload, true, false).subscribe((v) => values.push(v));
        await flush();

        expect(values).toEqual([false]);
        subscription.unsubscribe();
    });

    it('should render as not enforced and never ask on a server without the decisions API', async () => {
        await operator.handleConfigs({
            configs: [{id: 'Version', value: '11.11.0'}],
            configsToDelete: [],
            prepareRecordsOnly: false,
        });

        const permissions: boolean[] = [];
        const shouldFetch: boolean[] = [];
        const permissionSubscription = observeRenderPermission(operator.database, serverUrl, channelId, upload, true, false).subscribe((v) => permissions.push(v));
        const shouldFetchSubscription = observeShouldFetchRenderPermissions(operator.database, serverUrl, channelId).subscribe((v) => shouldFetch.push(v));
        await flush();

        expect(permissions).toEqual([true]);
        expect(shouldFetch).toEqual([false]);
        permissionSubscription.unsubscribe();
        shouldFetchSubscription.unsubscribe();
    });

    it('should ask again when an answer lands already stale, instead of treating it as a repeat', async () => {
        const values: boolean[] = [];
        const subscription = observeShouldFetchRenderPermissions(operator.database, serverUrl, channelId).subscribe((v) => values.push(v));
        await flush();

        await invalidateChannelRedaction(serverUrl, channelId, RedactionInvalidationReason.ChannelPolicy);
        await flush();

        // Requested under the epoch before the invalidation.
        RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 1, decisions: denied}, RENDER_PERMISSIONS_TTL_MS);
        await flush();

        RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 2, decisions: denied}, RENDER_PERMISSIONS_TTL_MS);
        await flush();

        expect(values).toEqual([true, true, true, false]);
        subscription.unsubscribe();
    });

    it('should end with the decision from after an invalidation that landed while a request was in flight', async () => {
        // Wires the observable to the fetch the way useFetchRenderPermissions does.
        const searchChannelActionDecisions = jest.fn().
            mockImplementationOnce(async () => {
                await invalidateChannelRedaction(serverUrl, channelId, RedactionInvalidationReason.ChannelPolicy);
                return {decisions: {[upload]: {allowed: true, evaluated: true}}};
            }).
            mockResolvedValueOnce({decisions: denied});
        jest.spyOn(NetworkManager, 'getClient').mockReturnValue({searchChannelActionDecisions} as unknown as ReturnType<typeof NetworkManager.getClient>);

        const subscription = observeShouldFetchRenderPermissions(operator.database, serverUrl, channelId).subscribe((shouldFetch) => {
            if (shouldFetch) {
                fetchRenderPermissions(serverUrl, channelId);
            }
        });
        for (let i = 0; i < 10; i++) {
            // eslint-disable-next-line no-await-in-loop
            await flush();
        }

        expect(searchChannelActionDecisions).toHaveBeenCalledTimes(2);
        expect(RenderPermissionsStore.getEntry(serverUrl, channelId)?.decisions).toEqual(denied);
        subscription.unsubscribe();
    });

    describe('observeChannelActionDenied', () => {
        const write = RenderPermissionAction.ChannelWriteAccess;

        const setLicenseSku = (sku: string) => operator.handleSystem({
            systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: sku}}],
            prepareRecordsOnly: false,
        });

        it('should be denied by an evaluated deny on Enterprise Advanced', async () => {
            await setLicenseSku(License.SKU_SHORT_NAME.EnterpriseAdvanced);
            RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 1, decisions: {[write]: {allowed: false, evaluated: true}}}, RENDER_PERMISSIONS_TTL_MS);

            expect(await firstValueFrom(observeChannelActionDenied(operator.database, serverUrl, channelId, write))).toBe(true);
        });

        it('should not be denied below Enterprise Advanced, where the server does not enforce channel access', async () => {
            await setLicenseSku(License.SKU_SHORT_NAME.Enterprise);
            RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 1, decisions: {[write]: {allowed: false, evaluated: true}}}, RENDER_PERMISSIONS_TTL_MS);

            expect(await firstValueFrom(observeChannelActionDenied(operator.database, serverUrl, channelId, write))).toBe(false);
        });

        it('should be denied by a fail-closed deny on Enterprise Advanced', async () => {
            await setLicenseSku(License.SKU_SHORT_NAME.EnterpriseAdvanced);
            RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 1, decisions: {[write]: {allowed: false, evaluated: true, reason: 'restricted_by_policy'}}}, RENDER_PERMISSIONS_TTL_MS);

            expect(await firstValueFrom(observeChannelActionDenied(operator.database, serverUrl, channelId, write))).toBe(true);
        });

        it('should not be denied while the ChannelPermissionActions flag is off', async () => {
            await setLicenseSku(License.SKU_SHORT_NAME.EnterpriseAdvanced);
            await operator.handleConfigs({
                configs: [{id: 'FeatureFlagChannelPermissionActions', value: 'false'}],
                configsToDelete: [],
                prepareRecordsOnly: false,
            });
            RenderPermissionsStore.setEntry(serverUrl, channelId, {epoch: 1, decisions: {[write]: {allowed: false, evaluated: true}}}, RENDER_PERMISSIONS_TTL_MS);

            expect(await firstValueFrom(observeChannelActionDenied(operator.database, serverUrl, channelId, write))).toBe(false);
        });
    });

    describe('observeDmGmReadDeniedEverywhere', () => {
        const storeReadDecision = (decision: RenderPermissionDecision) => {
            const claim = DmGmAccessStore.startFetch(serverUrl) as object;
            DmGmAccessStore.finishFetch(serverUrl, claim, {decisions: {[DmGmAction.ReadAccess]: decision}});
        };

        afterEach(() => {
            DmGmAccessStore.removeServer(serverUrl);
        });

        it('should follow the session read answer on Enterprise Advanced', async () => {
            await operator.handleSystem({
                systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: License.SKU_SHORT_NAME.EnterpriseAdvanced}}],
                prepareRecordsOnly: false,
            });
            const values: boolean[] = [];
            const subscription = observeDmGmReadDeniedEverywhere(operator.database).subscribe((v) => values.push(v));
            await flush();

            storeReadDecision({allowed: false, evaluated: true});
            await flush();
            storeReadDecision({allowed: false, evaluated: true, depends_on_other_users: true});
            await flush();
            subscription.unsubscribe();

            expect(values).toEqual([false, true, false]);
        });

        it('should not be denied below Enterprise Advanced, where the server does not enforce channel access', async () => {
            storeReadDecision({allowed: false, evaluated: true});

            expect(await firstValueFrom(observeDmGmReadDeniedEverywhere(operator.database))).toBe(false);
        });
    });

    describe('isChannelAccessEnforced', () => {
        const storeAccessSettings = async (channelPermissionActions: string, skuShortName: string) => {
            await operator.handleConfigs({
                configs: [{id: 'FeatureFlagChannelPermissionActions', value: channelPermissionActions}],
                configsToDelete: [],
                prepareRecordsOnly: false,
            });
            await operator.handleSystem({
                systems: [{id: SYSTEM_IDENTIFIERS.LICENSE, value: {IsLicensed: 'true', SkuShortName: skuShortName}}],
                prepareRecordsOnly: false,
            });
        };

        it('should be enforced with the ChannelPermissionActions flag on an Enterprise Advanced license', async () => {
            await storeAccessSettings('true', 'advanced');
            expect(await isChannelAccessEnforced(operator.database)).toBe(true);
        });

        it('should not be enforced while the ChannelPermissionActions flag is off', async () => {
            await storeAccessSettings('false', 'advanced');
            expect(await isChannelAccessEnforced(operator.database)).toBe(false);
        });

        it('should not be enforced below an Enterprise Advanced license', async () => {
            await storeAccessSettings('true', 'professional');
            expect(await isChannelAccessEnforced(operator.database)).toBe(false);
        });
    });
});
