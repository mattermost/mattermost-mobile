// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {randomBytes} from 'node:crypto';

// The specs that sign in through Keycloak make their own users with the realm's admin API, so a case
// can set the name or attributes of its user and no case depends on a shared account.

export type KeycloakAdminConfig = {
    baseUrl: string;
    realm: string;
    adminUsername: string;
    adminPassword: string;
};

export type KeycloakUser = {
    username: string;
    email: string;
    firstName: string;
    lastName: string;
    password: string;

    /** Attributes the realm's mappers can release as claims; each name holds a list of values. */
    attributes?: Record<string, string[]>;
};

export type AdminFetch = (url: string, init: {method: string; headers: Record<string, string>; body?: string}) => Promise<Pick<Response, 'ok' | 'status' | 'headers' | 'json' | 'text'>>;

const defaultFetch: AdminFetch = (url, init) => fetch(url, init);

const ID_BYTES = 4;

/**
 * @param prefix - start of the username
 * @returns a user with a unique username and email, and a password the Keycloak login accepts
 */
export const generateKeycloakUser = (prefix: string): KeycloakUser => {
    const id = randomBytes(ID_BYTES).toString('hex');
    return {
        username: `${prefix}${id}`,
        email: `${prefix}${id}@sample.mattermost.com`,
        firstName: `First${id}`,
        lastName: `Last${id}`,
        password: `P${id}!Kc1234`,
    };
};

const baseOf = (config: KeycloakAdminConfig) => config.baseUrl.replace(/\/$/, '');

const adminToken = async (config: KeycloakAdminConfig, fetchImpl: AdminFetch): Promise<string> => {
    const response = await fetchImpl(`${baseOf(config)}/realms/master/protocol/openid-connect/token`, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({grant_type: 'password', client_id: 'admin-cli', username: config.adminUsername, password: config.adminPassword}).toString(),
    });
    if (!response.ok) {
        throw new Error(`Keycloak admin login failed with status ${response.status}`);
    }
    const {access_token: token} = await response.json() as {access_token?: string};
    if (!token) {
        throw new Error('Keycloak admin login returned no access token');
    }
    return token;
};

const usersUrl = (config: KeycloakAdminConfig) => `${baseOf(config)}/admin/realms/${config.realm}/users`;

const authorized = (token: string, json = false): Record<string, string> => ({Authorization: `Bearer ${token}`, ...(json ? {'Content-Type': 'application/json'} : {})});

const failure = async (what: string, response: Pick<Response, 'status' | 'text'>): Promise<Error> => {
    // The body names what Keycloak rejected (for example a duplicate email); it holds no credentials.
    return new Error(`${what} failed with status ${response.status}: ${await response.text()}`);
};

/**
 * Creates the user in the realm, enabled and with a permanent password.
 * @param config - the realm and its admin account
 * @param user - the user to create
 * @param fetchImpl - the HTTP client, replaceable in unit tests
 * @returns the Keycloak id of the user, which is the "sub" claim of its OpenID tokens
 */
export const createKeycloakUser = async (config: KeycloakAdminConfig, user: KeycloakUser, fetchImpl: AdminFetch = defaultFetch): Promise<string> => {
    const token = await adminToken(config, fetchImpl);
    const response = await fetchImpl(usersUrl(config), {
        method: 'POST',
        headers: authorized(token, true),
        body: JSON.stringify({
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            enabled: true,
            emailVerified: true,
            attributes: user.attributes,
            credentials: [{type: 'password', value: user.password, temporary: false}],
        }),
    });
    if (!response.ok) {
        throw await failure('Keycloak user creation', response);
    }
    const id = response.headers.get('Location')?.split('/').pop();
    if (!id) {
        throw new Error('Keycloak user creation returned no Location header to read the user id from');
    }
    return id;
};

/**
 * Changes the name or attributes of a user. A PUT replaces the user it is given, so this reads the user
 * first and sends it back whole with the changes.
 * @param config - the realm and its admin account
 * @param userId - the Keycloak id of the user
 * @param changes - the fields to change
 * @param fetchImpl - the HTTP client, replaceable in unit tests
 */
export const updateKeycloakUser = async (config: KeycloakAdminConfig, userId: string, changes: Partial<Pick<KeycloakUser, 'firstName' | 'lastName' | 'attributes'>>, fetchImpl: AdminFetch = defaultFetch): Promise<void> => {
    const token = await adminToken(config, fetchImpl);
    const url = `${usersUrl(config)}/${userId}`;
    const read = await fetchImpl(url, {method: 'GET', headers: authorized(token)});
    if (!read.ok) {
        throw await failure('Keycloak user read', read);
    }
    const current = await read.json() as Record<string, unknown>;
    const write = await fetchImpl(url, {method: 'PUT', headers: authorized(token, true), body: JSON.stringify({...current, ...changes})});
    if (!write.ok) {
        throw await failure('Keycloak user update', write);
    }
};

/**
 * Removes the user; a user that is already gone is not an error.
 * @param config - the realm and its admin account
 * @param userId - the Keycloak id of the user
 * @param fetchImpl - the HTTP client, replaceable in unit tests
 */
export const deleteKeycloakUser = async (config: KeycloakAdminConfig, userId: string, fetchImpl: AdminFetch = defaultFetch): Promise<void> => {
    const token = await adminToken(config, fetchImpl);
    const response = await fetchImpl(`${usersUrl(config)}/${userId}`, {method: 'DELETE', headers: authorized(token)});
    if (!response.ok && response.status !== 404) {
        throw await failure('Keycloak user deletion', response);
    }
};
