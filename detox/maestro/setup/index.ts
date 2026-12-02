// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * Applies the server state the Maestro flows need to SITE_1_URL. Run it before fixtures/seed.ts.
 *
 * Usage (from detox/, whose tsconfig resolves the shared baseline): npm run maestro:server-setup
 *
 * Environment variables:
 *   SITE_1_URL - the server (required)
 *   ADMIN_USERNAME / ADMIN_PASSWORD - admin credentials (required)
 */

/* eslint-disable no-process-env */

import {readCredentialsFromEnv} from '../../provision/env';
import {createMattermostClient, login} from '../../provision/http-client';
import {logError, logInfo} from '../../provision/log';

import {setupMaestroServer} from './server_setup';

async function main(): Promise<void> {
    const serverUrl = process.env.SITE_1_URL;
    if (!serverUrl) {
        throw new Error('SITE_1_URL is required');
    }
    const client = createMattermostClient(serverUrl.replace(/\/+$/, ''));
    const token = await login(client, readCredentialsFromEnv());
    await setupMaestroServer(client, token, {log: (message) => logInfo(`maestro server setup: ${message}`)});
    logInfo('maestro server setup complete');
}

main().catch((error: unknown) => {
    logError(`maestro server setup failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
});
