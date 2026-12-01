// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {MAESTRO_BASELINE_KEYS, setupMaestroServer} from './server_setup';

import type {MattermostClient} from '../../provision/types';

type Json = Record<string, any>;

const RUNNING = 2;
const fast = {waitMs: 1000, pollMs: 0};

const freshConfig = (): Json => ({
    PluginSettings: {Plugins: {'com.mattermost.calls': {DefaultEnabled: true}}},
    FileSettings: {MaxFileSize: 104857600, EnableFileAttachments: true, EnableMobileUpload: true, EnableMobileDownload: true},
    EmailSettings: {EnableSignInWithEmail: true, EnableSignInWithUsername: true},
    SupportSettings: {CustomTermsOfServiceEnabled: false, AllowDownloadLogs: true},
    ServiceSettings: {EnableMultifactorAuthentication: false},
    TeamSettings: {ExperimentalViewArchivedChannels: false},
    FeatureFlags: {},
});

const merge = (target: Json, patch: Json) => {
    for (const [key, value] of Object.entries(patch)) {
        if (value && typeof value === 'object' && !Array.isArray(value) && target[key] && typeof target[key] === 'object') {
            merge(target[key], value);
        } else {
            target[key] = value;
        }
    }
};

type FakeOptions = {
    license?: Json;
    plugins?: {active: string[]; inactive: string[]};
    environment?: Json;
    ignorePatches?: boolean;
    edit?: (config: Json) => void;
};

/** A server answering what setup reads and applying config patches; records every call and patch body. */
const fakeServer = (opts: FakeOptions = {}) => {
    const config = freshConfig();
    opts.edit?.(config);
    const environment = opts.environment ?? {};
    const environmentPinned = (patch: Json, pinned: Json) => {
        for (const [key, value] of Object.entries(pinned)) {
            if (value === true) {
                delete patch[key];
            } else if (patch[key] && typeof value === 'object') {
                environmentPinned(patch[key], value);
            }
        }
    };
    const calls: string[] = [];
    const patches: Json[] = [];
    const plugins = opts.plugins ?? {active: ['com.mattermost.calls'], inactive: []};
    const client = {
        serverUrl: 'https://site.example.test',
        request: async (method: string, path: string, body?: Json) => {
            calls.push(`${method} ${path}`);
            const ok = (data: unknown) => ({status: 200, data, headers: {}});
            switch (`${method} ${path}`) {
                case 'GET /api/v4/license/client?format=old':
                    return ok(opts.license ?? {IsLicensed: 'true', SkuShortName: 'advanced'});
                case 'GET /api/v4/plugins':
                    return ok({active: plugins.active.map((id) => ({id})), inactive: plugins.inactive.map((id) => ({id}))});
                case 'POST /api/v4/plugins/com.mattermost.calls/enable':
                    plugins.inactive = plugins.inactive.filter((id) => id !== 'com.mattermost.calls');
                    plugins.active = [...plugins.active, 'com.mattermost.calls'];
                    return ok({status: 'OK'});
                case 'GET /api/v4/plugins/statuses':
                    return ok([{plugin_id: 'com.mattermost.calls', state: RUNNING, version: '1.0.0'}]);
                case 'GET /api/v4/config':
                    return ok(JSON.parse(JSON.stringify(config)));
                case 'GET /api/v4/config/environment':
                    return ok(environment);
                case 'PUT /api/v4/config/patch': {
                    const patch = JSON.parse(JSON.stringify(body ?? {}));
                    patches.push(JSON.parse(JSON.stringify(patch)));
                    environmentPinned(patch, environment);
                    if (!opts.ignorePatches) {
                        merge(config, patch);
                    }
                    return ok(config);
                }
                default:
                    return {status: 404, data: {message: 'not found'}, headers: {}};
            }
        },
    } as unknown as MattermostClient;
    return {client, calls, patches, config};
};

describe('setupMaestroServer', () => {
    it('should write only the drifted Maestro keys and leave other server settings alone', async () => {
        const server = fakeServer({edit: (config) => {
            config.FileSettings.EnableMobileUpload = false;
            config.SupportSettings.CustomTermsOfServiceEnabled = true;
            config.SupportSettings.AllowDownloadLogs = false;
        }});

        await setupMaestroServer(server.client, 'token', {pluginWait: fast});

        assert.equal(server.patches.length, 1);
        assert.deepEqual(server.patches[0], {FileSettings: {EnableMobileUpload: true}, SupportSettings: {CustomTermsOfServiceEnabled: false}});
        assert.equal(server.config.FileSettings.EnableMobileUpload, true);
        assert.equal(server.config.SupportSettings.AllowDownloadLogs, false);
        assert.equal(server.config.TeamSettings.ExperimentalViewArchivedChannels, false);
    });

    it('should write nothing on a server already at the Maestro baseline', async () => {
        const server = fakeServer();
        await setupMaestroServer(server.client, 'token', {pluginWait: fast});
        assert.equal(server.patches.length, 0);
        assert.equal(server.calls.some((call) => call.includes('remotecluster') || call.includes('access_control')), false);
    });

    it('should enable the Calls plugin before writing its setting', async () => {
        const server = fakeServer({
            plugins: {active: [], inactive: ['com.mattermost.calls']},
            edit: (config) => {
                config.PluginSettings.Plugins['com.mattermost.calls'].DefaultEnabled = false;
            },
        });

        await setupMaestroServer(server.client, 'token', {pluginWait: fast});

        const enable = server.calls.indexOf('POST /api/v4/plugins/com.mattermost.calls/enable');
        const patch = server.calls.indexOf('PUT /api/v4/config/patch');
        assert.ok(enable >= 0 && patch > enable);
        assert.equal(server.config.PluginSettings.Plugins['com.mattermost.calls'].DefaultEnabled, true);
    });

    for (const [label, license] of [['an unlicensed', {IsLicensed: 'false'}], ['an Entry', {IsLicensed: 'true', SkuShortName: 'entry'}]] as const) {
        it(`should fail on ${label} server without requesting a trial licence or writing config`, async () => {
            const server = fakeServer({license});
            await assert.rejects(setupMaestroServer(server.client, 'token', {pluginWait: fast}), /never requests a trial licence/);
            assert.deepEqual(server.calls, ['GET /api/v4/license/client?format=old']);
        });
    }

    it('should fail when the Calls plugin is not on the server', async () => {
        const server = fakeServer({plugins: {active: [], inactive: []}});
        await assert.rejects(setupMaestroServer(server.client, 'token', {pluginWait: fast}), /not on the server/);
        assert.equal(server.patches.length, 0);
    });

    it('should fail when a Maestro key is pinned by the environment to another value', async () => {
        const server = fakeServer({
            environment: {FileSettings: {EnableMobileUpload: true}},
            edit: (config) => {
                config.FileSettings.EnableMobileUpload = false;
            },
        });
        await assert.rejects(setupMaestroServer(server.client, 'token', {pluginWait: fast}), /could not be applied/);
    });

    it('should fail when the server answers a write but keeps its value', async () => {
        const server = fakeServer({
            ignorePatches: true,
            edit: (config) => {
                config.EmailSettings.EnableSignInWithEmail = false;
            },
        });
        await assert.rejects(setupMaestroServer(server.client, 'token', {pluginWait: fast}), /could not be applied/);
        assert.equal(server.patches.length, 1);
    });

    it('should fail and name the Maestro keys the server does not define', async () => {
        const server = fakeServer({edit: (config) => {
            delete config.FileSettings.EnableMobileUpload;
            delete config.ServiceSettings.EnableMultifactorAuthentication;
        }});
        await assert.rejects(
            setupMaestroServer(server.client, 'token', {pluginWait: fast}),
            /does not define Maestro baseline key\(s\): FileSettings\.EnableMobileUpload, ServiceSettings\.EnableMultifactorAuthentication$/,
        );
        assert.equal(server.patches.length, 0);
    });

    it('should name only keys of the shared server baseline', () => {
        assert.equal(new Set(MAESTRO_BASELINE_KEYS).size, MAESTRO_BASELINE_KEYS.length);
        assert.equal(MAESTRO_BASELINE_KEYS.includes('SupportSettings.AllowDownloadLogs' as never), false);
    });
});
