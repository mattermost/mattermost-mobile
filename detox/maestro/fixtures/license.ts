// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-console */

type ClientLicense = {IsLicensed?: string; SkuShortName?: string};

export type LicenseRequest = (method: 'GET' | 'POST', urlPath: string, body: object | null, token: string) => Promise<unknown>;

export type LicenseOptions = {

    /**
     * Fail when a paid licence cannot be confirmed instead of requesting a trial licence. e2e-test-stack servers
     * (MAESTRO_REQUIRE_PAID_LICENSE, set by e2e-maestro-template-v2.yml) are created licensed and must never take one.
     */
    requirePaid: boolean;
};

const TRIAL_LICENSE_REQUEST = {
    users: 1000,
    terms_accepted: true,
    receive_emails_accepted: true,
    contact_name: 'E2E Test',
    contact_email: 'admin@example.mattermost.com',
    company_name: 'Mattermost E2E',
    company_country: 'US',
    company_size: 'ONE_TO_50',
};

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

const NO_TRIAL = 'MAESTRO_REQUIRE_PAID_LICENSE is set, so no trial licence is requested';

/** The in-app Report a Problem flows need a paid (non-Entry) licence. */
export async function ensureEnterpriseLicense(request: LicenseRequest, adminToken: string, opts: LicenseOptions): Promise<void> {
    let found: string;
    try {
        const license = (await request('GET', '/api/v4/license/client?format=old', null, adminToken)) as ClientLicense;
        const sku = String(license.SkuShortName || '').toLowerCase();
        if (license.IsLicensed === 'true' && sku && sku !== 'entry') {
            console.log('[seed] Server already has Enterprise license.');
            return;
        }
        found = `licensed ${license.IsLicensed ?? 'unknown'}, sku '${sku}'`;
        if (license.IsLicensed === 'true' && !opts.requirePaid) {
            console.log('[seed] Entry license detected — requesting trial upgrade for in-app Report a Problem flows...');
        }
    } catch (err) {
        if (opts.requirePaid) {
            throw new Error(`[seed] Could not confirm a paid license: ${errorMessage(err)}. ${NO_TRIAL}`);
        }
        console.warn(`[seed] License check failed: ${errorMessage(err)}. Will try requesting trial anyway.`);
        found = 'unknown';
    }

    if (opts.requirePaid) {
        throw new Error(`[seed] The server has no paid license (${found}). ${NO_TRIAL}`);
    }

    console.log('[seed] Requesting trial Enterprise license...');
    try {
        await request('POST', '/api/v4/trial-license', TRIAL_LICENSE_REQUEST, adminToken);
        console.log('[seed] Trial Enterprise license activated.');
    } catch (err) {
        console.warn(`[seed] Failed to request trial license: ${errorMessage(err)}`);
    }
}
