// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * The server state the Maestro flows need, applied by the Maestro suite itself on an e2e-test-stack server
 * (E2E_PIPELINE=v2), where no provisioning runs. Per-run data (team, channel, users, Calls in the channel) stays in
 * fixtures/seed.ts, and config a single flow flips stays with that flow or its CI step.
 */

import {ensurePrepackagedPlugin} from '../../provision/plugins';
import {createBaselineTransport} from '../../provision/server-config';
import {applyBaseline, formatBaselineReport, isBaselineKey, verifyBaseline} from '../../shared/server-baseline';

import type {MattermostClient} from '../../provision/types';

export const CALLS_PLUGIN_ID = 'com.mattermost.calls';

/**
 * The server-baseline keys the flows depend on: Calls on in new channels, uploads for the bookmark and file flows, and
 * nothing between email or username sign-in and the home screen. AllowDownloadLogs is left out: run_ci_batches.sh and
 * the MM-T67856_4 flow own it.
 */
export const MAESTRO_BASELINE_KEYS = [
    `PluginSettings.Plugins[${CALLS_PLUGIN_ID}].DefaultEnabled`,
    'FileSettings.MaxFileSize',
    'FileSettings.EnableFileAttachments',
    'FileSettings.EnableMobileUpload',
    'FileSettings.EnableMobileDownload',
    'EmailSettings.EnableSignInWithEmail',
    'EmailSettings.EnableSignInWithUsername',
    'SupportSettings.CustomTermsOfServiceEnabled',
    'ServiceSettings.EnableMultifactorAuthentication',
] as const;

for (const key of MAESTRO_BASELINE_KEYS) {
    if (!isBaselineKey(key)) {
        throw new Error(`${key} is not a key of detox/shared/server-baseline.ts`);
    }
}

type ClientLicense = {IsLicensed?: string; SkuShortName?: string};

export type SetupOptions = {
    log?: (message: string) => void;

    /** Passed to ensurePrepackagedPlugin; tests shorten the wait. */
    pluginWait?: {waitMs?: number; pollMs?: number};
};

/**
 * e2e-test-stack servers are created licensed. A server without a paid licence fails here, because seed.ts would
 * otherwise request a trial licence for the Report a Problem flows.
 */
export async function assertLicensed(client: MattermostClient, token: string): Promise<string> {
    const res = await client.request<ClientLicense>('GET', '/api/v4/license/client?format=old', undefined, token);
    if (res.status >= 400) {
        throw new Error(`GET /api/v4/license/client failed (HTTP ${res.status})`);
    }
    const sku = String(res.data?.SkuShortName ?? '').toLowerCase();
    if (res.data?.IsLicensed !== 'true' || !sku || sku === 'entry') {
        throw new Error(`the server has no paid licence (licensed ${res.data?.IsLicensed ?? 'unknown'}, sku '${sku}'); Maestro server setup never requests a trial licence`);
    }
    return sku;
}

/** Licence check, the Calls plugin running, then the flows' baseline keys applied and verified. Throws on any failure. */
export async function setupMaestroServer(client: MattermostClient, token: string, opts: SetupOptions = {}): Promise<void> {
    const log = opts.log ?? (() => undefined);
    const serverUrl = client.serverUrl;

    const sku = await assertLicensed(client, token);
    log(`licence ${sku}`);

    // Before the baseline: the server hides a plugin's settings until the plugin is installed.
    await ensurePrepackagedPlugin(client, token, CALLS_PLUGIN_ID, opts.pluginWait);

    const transport = createBaselineTransport(client, token);
    const applied = await applyBaseline(transport, {serverUrl, only: MAESTRO_BASELINE_KEYS, cleanup: false, log});
    log(formatBaselineReport(applied));
    if (!applied.ok) {
        throw new Error('the Maestro server baseline could not be applied');
    }

    const verified = await verifyBaseline(transport, {serverUrl, only: MAESTRO_BASELINE_KEYS});
    if (!verified.ok) {
        log(formatBaselineReport(verified));
        throw new Error('the Maestro server baseline did not hold after it was applied');
    }
}
