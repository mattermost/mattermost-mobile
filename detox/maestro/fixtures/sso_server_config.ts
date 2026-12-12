// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-console */

// NOTE: no CI lane runs these SSO Maestro flows yet. Run them by hand (or from a future lane): seed the
// server with fixtures/seed.ts, export the Keycloak variables below, run `apply <variant>`, run the flows
// under flows/sso with the Maestro CLI, then run `restore`.
//
// Prepares the server for the flows under flows/sso (real system browser, default login mode) and puts
// the settings back afterwards. It reuses the Keycloak config patches of the Detox SSO specs
// (detox/e2e/support/sso_keycloak.ts) instead of duplicating them.
//
//   npx tsx detox/maestro/fixtures/sso_server_config.ts apply saml|saml-code-exchange|openid
//   npx tsx detox/maestro/fixtures/sso_server_config.ts restore
//
// Reads SITE_1_URL and ADMIN_TOKEN (set by fixtures/seed.ts) and the Keycloak variables the E2E stack
// exports: KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_SAML_CLIENT_ID, KEYCLOAK_SAML_IDP_CERT_FILE,
// KEYCLOAK_OIDC_CLIENT_ID, KEYCLOAK_OIDC_CLIENT_SECRET. The settings it changes are saved to
// MAESTRO_SSO_STATE_FILE (default: the OS temp dir) on the first apply, so that applying twice still
// restores the original server. OAuth client Id and Secret are not restored: the server returns secrets
// masked, so a saved secret cannot be written back (see detox/e2e/support/sso_config.ts).

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {keycloakOpenIdPatch, keycloakSamlPatch, type KeycloakFacts} from '../../e2e/support/sso_keycloak';
import {env, required} from '../lib/env';

const VARIANTS = ['saml', 'saml-code-exchange', 'openid'] as const;
type Variant = typeof VARIANTS[number];

// Keyed by the server URL, so a stale file from another server is never restored onto a different one.
const serverKey = crypto.createHash('sha256').update(required('SITE_1_URL').replace(/\/$/, '')).digest('hex').slice(0, 12);
const STATE_FILE = env('MAESTRO_SSO_STATE_FILE', path.join(os.tmpdir(), `maestro-sso-server-config-${serverKey}.json`));

// The sections the patches below change. Only these fields are saved and restored.
const RESTORE_FIELDS: Record<string, string[]> = {
    SamlSettings: ['Enable', 'Verify', 'Encrypt', 'SignRequest', 'IdpCertificateFile', 'ServiceProviderIdentifier', 'AssertionConsumerServiceURL', 'EmailAttribute', 'UsernameAttribute', 'LoginButtonText'],
    OpenIdSettings: ['Enable', 'DiscoveryEndpoint', 'AuthEndpoint', 'TokenEndpoint', 'UserAPIEndpoint', 'ButtonText', 'Scope', 'UsePreferredUsername'],
    NativeAppSettings: ['MobileExternalBrowser'],
};

type Section = Record<string, unknown>;
type Config = Record<string, Section>;
type Snapshot = {server: string; saved: Config; flags: Section};

const siteUrl = (): string => required('SITE_1_URL').replace(/\/$/, '');

// A snapshot kept in MAESTRO_SSO_STATE_FILE has no server hash in its name, so it records its own server and refuses
// to be applied over, or restored onto, another one.
const readSnapshot = (): Snapshot | undefined => {
    if (!fs.existsSync(STATE_FILE)) {
        return undefined;
    }
    const snapshot = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Snapshot;
    if (snapshot.server !== siteUrl()) {
        throw new Error('sso_server_config: the state file was saved for another server; restore that server first or use another MAESTRO_SSO_STATE_FILE');
    }

    return snapshot;
};

const api = async (method: string, apiPath: string, body?: unknown): Promise<Config> => {
    const response = await fetch(`${siteUrl()}/api/v4${apiPath}`, {
        method,
        headers: {Authorization: `Bearer ${required('ADMIN_TOKEN')}`, 'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
        // The body can echo config values, so only the status is reported
        throw new Error(`sso_server_config: ${method} ${apiPath} failed with HTTP ${response.status}`);
    }

    return response.json() as Promise<Config>;
};

const keycloakFacts = (): KeycloakFacts => ({
    baseUrl: required('KEYCLOAK_URL'),
    realm: required('KEYCLOAK_REALM'),
    samlClientId: required('KEYCLOAK_SAML_CLIENT_ID'),
    samlIdpCertificateFile: required('KEYCLOAK_SAML_IDP_CERT_FILE'),
    oidcClientId: required('KEYCLOAK_OIDC_CLIENT_ID'),
    oidcClientSecret: required('KEYCLOAK_OIDC_CLIENT_SECRET'),
});

const pick = (config: Config): Config => {
    const saved: Config = {};
    for (const [section, fields] of Object.entries(RESTORE_FIELDS)) {
        const current = config[section];
        if (current) {
            saved[section] = Object.fromEntries(fields.filter((field) => field in current).map((field) => [field, current[field]]));
        }
    }

    return saved;
};

// Default login mode: the app opens the system browser itself, so the external-browser handoff stays off.
const patchFor = (variant: Variant): Config => {
    const facts = keycloakFacts();
    const provider = variant === 'openid' ? keycloakOpenIdPatch(facts) : keycloakSamlPatch(facts, siteUrl());

    return {...provider, NativeAppSettings: {MobileExternalBrowser: false}};
};

const apply = async (variant: Variant) => {
    // Checked before anything is read from or changed on the server
    const existing = readSnapshot();
    const config = await api('GET', '/config');
    const flags = config.FeatureFlags ?? {};
    if (!existing) {
        const snapshot: Snapshot = {server: siteUrl(), saved: pick(config), flags};
        fs.writeFileSync(STATE_FILE, JSON.stringify(snapshot), {mode: 0o600});
    }

    // FeatureFlags are plain bools, so a patch with one flag sets every other flag to false: patch them back in full.
    const exchange = variant === 'saml-code-exchange';
    const patched = await api('PUT', '/config/patch', {...patchFor(variant), FeatureFlags: {...flags, MobileSSOCodeExchange: exchange}});
    if (exchange && patched.FeatureFlags?.MobileSSOCodeExchange !== true) {
        throw new Error('sso_server_config: the server ignored the MobileSSOCodeExchange flag; set MM_FEATUREFLAGS_MOBILESSOCODEEXCHANGE=true in its environment');
    }
    console.log(`[sso_server_config] applied ${variant}`);
};

const restore = async () => {
    const snapshot = readSnapshot();
    if (!snapshot) {
        console.log('[sso_server_config] nothing to restore');
        return;
    }

    const {saved, flags} = snapshot;
    await api('PUT', '/config/patch', {...saved, FeatureFlags: flags});

    // Kept until the restore succeeded, so a failed one can be retried
    fs.rmSync(STATE_FILE);
    console.log('[sso_server_config] restored');
};

const main = async () => {
    const [command, variant] = process.argv.slice(2);
    if (command === 'apply' && VARIANTS.includes(variant as Variant)) {
        await apply(variant as Variant);
    } else if (command === 'restore') {
        await restore();
    } else {
        console.error(`usage: sso_server_config.ts apply ${VARIANTS.join('|')} | restore`);
        process.exit(2);
    }
};

main().catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
});
