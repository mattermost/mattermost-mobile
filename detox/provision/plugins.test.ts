// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {DEMO_PLUGIN_REQUIREMENT, REQUIRED_PLUGINS} from './constants';
import {demoPluginSettingsPatch, demoPluginViolation, ensurePluginUploadsEnabled, installPluginFromFile, strayPluginIds} from './plugins';

import type {MattermostClient} from './types';

describe('strayPluginIds', () => {
    it('should keep prepackaged and provisioned plugins and return the rest', () => {
        const active = [
            {id: 'com.mattermost.calls'},
            {id: 'com.mattermost.demo-plugin'},
            {id: 'mattermost-ai'},
            {id: 'zoom'},
            {id: 'com.example.leftover'},
        ];
        assert.deepEqual(strayPluginIds(active, [...REQUIRED_PLUGINS, DEMO_PLUGIN_REQUIREMENT]), ['com.example.leftover']);
    });

    it('should report the demo plugin as stray on a server it is not provisioned for', () => {
        const active = [{id: 'com.mattermost.demo-plugin'}, {id: 'com.example.leftover'}];
        assert.deepEqual(strayPluginIds(active, REQUIRED_PLUGINS), ['com.mattermost.demo-plugin', 'com.example.leftover']);
    });
});

describe('demoPluginViolation', () => {
    const active = [{id: 'com.mattermost.calls'}, {id: 'com.mattermost.demo-plugin'}];

    it('should flag an active demo plugin on a server provisioned without it', () => {
        assert.match(demoPluginViolation(active, false) ?? '', /com\.mattermost\.demo-plugin is active on a server provisioned without it/);
    });

    it('should allow the demo plugin when it was requested, or when it is not active', () => {
        assert.equal(demoPluginViolation(active, true), undefined);
        assert.equal(demoPluginViolation([{id: 'com.mattermost.calls'}], false), undefined);
        assert.equal(demoPluginViolation(undefined, false), undefined);
    });
});

describe('demoPluginSettingsPatch', () => {
    it('should turn DialogOnlyMode on for a missing or empty entry', () => {
        assert.deepEqual(demoPluginSettingsPatch({}), {DialogOnlyMode: true});
    });

    it('should keep other settings and replace any spelling of DialogOnlyMode', () => {
        assert.deepEqual(demoPluginSettingsPatch({username: 'demo', dialogonlymode: false}), {username: 'demo', DialogOnlyMode: true});
    });

    it('should leave an entry that already has DialogOnlyMode on', () => {
        assert.equal(demoPluginSettingsPatch({DialogOnlyMode: true}), null);
        assert.equal(demoPluginSettingsPatch({dialogonlymode: true, username: 'demo'}), null);
    });

    it('should not treat a string "true" as on', () => {
        assert.deepEqual(demoPluginSettingsPatch({dialogonlymode: 'true'}), {DialogOnlyMode: true});
    });
});

describe('ensurePluginUploadsEnabled', () => {
    it('should patch REST-writable upload settings without sending EnableUploads', async () => {
        const patches: unknown[] = [];
        const client = {
            serverUrl: 'https://site.example.test',
            request: async (method: string, path: string, body?: unknown) => {
                if (method === 'GET' && path === '/api/v4/config') {
                    return {status: 200, data: {PluginSettings: {Enable: false, EnableUploads: false, RequirePluginSignature: true}}, headers: {}};
                }
                if (method === 'GET' && path === '/api/v4/config/environment') {
                    return {status: 200, data: {PluginSettings: {}}, headers: {}};
                }
                if (method === 'PUT' && path === '/api/v4/config/patch') {
                    patches.push(body);
                    return {status: 200, data: {}, headers: {}};
                }
                return {status: 200, data: {}, headers: {}};
            },
        } as unknown as MattermostClient;

        await ensurePluginUploadsEnabled(client, 'token');
        assert.deepEqual(patches, [{PluginSettings: {Enable: true, RequirePluginSignature: false}}]);
    });

    it('should skip patching env-pinned settings and no-op when patchable settings already match', async () => {
        const patches: unknown[] = [];
        const client = {
            serverUrl: 'https://site.example.test',
            request: async (method: string, path: string, body?: unknown) => {
                if (method === 'GET' && path === '/api/v4/config') {
                    return {status: 200, data: {PluginSettings: {Enable: true, EnableUploads: false, RequirePluginSignature: true}}, headers: {}};
                }
                if (method === 'GET' && path === '/api/v4/config/environment') {
                    return {status: 200, data: {PluginSettings: {RequirePluginSignature: true}}, headers: {}};
                }
                if (method === 'PUT' && path === '/api/v4/config/patch') {
                    patches.push(body);
                }
                return {status: 200, data: {}, headers: {}};
            },
        } as unknown as MattermostClient;

        await ensurePluginUploadsEnabled(client, 'token');
        assert.deepEqual(patches, []);
    });
});

describe('installPluginFromFile', () => {
    it('should return a failed result instead of throwing on config transport errors', async () => {
        const client = {
            serverUrl: 'https://site.example.test',
            request: async () => {
                throw new Error('Request to https://site.example.test/api/v4/config timed out');
            },
        } as unknown as MattermostClient;

        const result = await installPluginFromFile(client, 'token', 'com.mattermost.demo-plugin', __filename);
        assert.deepEqual(result, {
            ok: false,
            status: 0,
            message: 'Request to https://site.example.test/api/v4/config timed out',
        });
    });
});
