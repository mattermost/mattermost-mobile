// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
    createKeycloakUser,
    deleteKeycloakUser,
    generateKeycloakUser,
    updateKeycloakUser,
    type AdminFetch,
    type KeycloakAdminConfig,
} from './sso_keycloak_admin';

const config: KeycloakAdminConfig = {baseUrl: 'https://kc.example.com/', realm: 'mattermost', adminUsername: 'admin', adminPassword: 'adminpw'};

type Call = {url: string; method: string; headers: Record<string, string>; body?: string};

// Answers the admin login first, then whatever the test scripts for the call that follows.
const scripted = (answer: (call: Call) => {status: number; body?: unknown; location?: string}) => {
    const calls: Call[] = [];
    const fetchImpl: AdminFetch = async (url, init) => {
        const call = {url, ...init};
        calls.push(call);
        const {status, body, location} = url.endsWith('/realms/master/protocol/openid-connect/token') ? {status: 200, body: {access_token: 'tok'}, location: undefined} : answer(call);
        return {
            ok: status >= 200 && status < 300,
            status,
            headers: {get: (name: string) => (name === 'Location' ? location ?? null : null)} as unknown as Headers,
            json: async () => body,
            text: async () => JSON.stringify(body ?? ''),
        };
    };
    return {calls, fetchImpl};
};

describe('generateKeycloakUser', () => {
    it('should give every user a unique name and email under the prefix', () => {
        const first = generateKeycloakUser('samlguest');
        const second = generateKeycloakUser('samlguest');
        assert.match(first.username, /^samlguest[0-9a-f]{8}$/);
        assert.equal(first.email, `${first.username}@sample.mattermost.com`);
        assert.notEqual(first.username, second.username);
    });
});

describe('createKeycloakUser', () => {
    it('should log in as the admin, create the enabled user with a permanent password and return its id', async () => {
        const {calls, fetchImpl} = scripted(() => ({status: 201, location: 'https://kc.example.com/admin/realms/mattermost/users/abc-123'}));
        const user = {...generateKeycloakUser('u'), attributes: {role: ['guest']}};

        const id = await createKeycloakUser(config, user, fetchImpl);

        assert.equal(id, 'abc-123');
        assert.equal(calls[0]?.url, 'https://kc.example.com/realms/master/protocol/openid-connect/token');
        assert.equal(new URLSearchParams(calls[0]?.body).get('client_id'), 'admin-cli');
        assert.equal(calls[1]?.url, 'https://kc.example.com/admin/realms/mattermost/users');
        assert.equal(calls[1]?.headers.Authorization, 'Bearer tok');
        const sent = JSON.parse(calls[1]?.body ?? '{}');
        assert.deepEqual(sent.credentials, [{type: 'password', value: user.password, temporary: false}]);
        assert.equal(sent.enabled, true);
        assert.deepEqual(sent.attributes, {role: ['guest']});
    });

    it('should report what Keycloak rejected without the credentials', async () => {
        const {fetchImpl} = scripted(() => ({status: 409, body: {errorMessage: 'User exists with same email'}}));

        await assert.rejects(
            createKeycloakUser(config, generateKeycloakUser('u'), fetchImpl),
            (error: Error) => error.message.includes('status 409') && error.message.includes('same email') && !error.message.includes('adminpw'),
        );
    });

    it('should fail clearly when the admin login is refused', async () => {
        const fetchImpl: AdminFetch = async () => ({ok: false, status: 401, headers: new Headers(), json: async () => ({}), text: async () => ''});

        await assert.rejects(createKeycloakUser(config, generateKeycloakUser('u'), fetchImpl), /Keycloak admin login failed with status 401/);
    });
});

describe('updateKeycloakUser', () => {
    it('should send the whole user back with only the changed fields replaced', async () => {
        const {calls, fetchImpl} = scripted((call) => (call.method === 'GET' ? {status: 200, body: {id: 'abc', username: 'u', firstName: 'Old', lastName: 'Name', email: 'u@x'}} : {status: 204}));

        await updateKeycloakUser(config, 'abc', {firstName: 'Renamed', lastName: 'Person'}, fetchImpl);

        assert.deepEqual(calls.map(({method}) => method), ['POST', 'GET', 'PUT']);
        assert.deepEqual(JSON.parse(calls[2]?.body ?? '{}'), {id: 'abc', username: 'u', firstName: 'Renamed', lastName: 'Person', email: 'u@x'});
    });
});

describe('deleteKeycloakUser', () => {
    it('should accept a user that is already gone', async () => {
        const {fetchImpl} = scripted(() => ({status: 404}));

        await deleteKeycloakUser(config, 'abc', fetchImpl);
    });

    it('should fail on any other refusal', async () => {
        const {fetchImpl} = scripted(() => ({status: 403, body: 'forbidden'}));

        await assert.rejects(deleteKeycloakUser(config, 'abc', fetchImpl), /Keycloak user deletion failed with status 403/);
    });
});
