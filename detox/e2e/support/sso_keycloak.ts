// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {findMetaRefreshUrl, parseForm} from './sso_keycloak_html';

// Detox cannot drive the system browser, so these helpers do the browser's part of an SSO login over
// HTTP: they follow the redirects with a cookie jar, post the Keycloak login form and return the
// callback link the server's "Login successful" page points the browser at. The spec then opens that
// link in the app with device.openURL.

export type KeycloakCredentials = {
    username: string;
    password: string;
};

export type KeycloakFacts = {
    baseUrl: string;
    realm: string;
    samlClientId: string;
    samlIdpCertificateFile: string;
    oidcClientId: string;
    oidcClientSecret: string;
};

export type FetchLike = (url: string, init: {method: string; headers: Record<string, string>; body?: string; redirect: 'manual'}) => Promise<Pick<Response, 'status' | 'headers' | 'text'>>;

export type SamlStartOptions = {

    /** S256 challenge of a code verifier, with the state the app would send along. */
    codeChallenge?: string;
    state?: string;

    /** Token of a team invite, which the server links to the account the login creates. */
    inviteToken?: string;
};

const MAX_STEPS = 15;

// Fields that mark a form as the page which posts the identity provider's answer back to the server.
const POST_BACK_FIELDS = ['SAMLResponse', 'code'];

const isPostBackForm = (fields: Record<string, string>) => POST_BACK_FIELDS.some((name) => name in fields);

const isExpired = (attributes: string[]): boolean => {
    for (const attribute of attributes) {
        const [key = '', value = ''] = attribute.split('=');
        const name = key.trim().toLowerCase();
        if (name === 'max-age' && Number(value.trim()) <= 0) {
            return true;
        }
        if (name === 'expires' && Date.parse(value.trim()) < Date.now()) {
            return true;
        }
    }

    return false;
};

/**
 * Minimal cookie jar: keeps the name and value of every cookie a host sets, which is all the login
 * flow needs (it never depends on paths or expiry).
 */
class CookieJar {
    private cookies = new Map<string, Map<string, string>>();

    store = (url: string, setCookies: string[]) => {
        const host = new URL(url).host;
        const jar = this.cookies.get(host) ?? new Map<string, string>();
        for (const setCookie of setCookies) {
            const [pair = '', ...attributes] = setCookie.split(';');
            const separator = pair.indexOf('=');
            if (separator <= 0) {
                continue;
            }
            const name = pair.slice(0, separator).trim();
            if (isExpired(attributes)) {
                // The server deletes a cookie by setting it expired
                jar.delete(name);
                continue;
            }
            jar.set(name, pair.slice(separator + 1).trim());
        }
        this.cookies.set(host, jar);
    };

    header = (url: string): string => {
        const jar = this.cookies.get(new URL(url).host);
        return jar ? [...jar].map(([name, value]) => `${name}=${value}`).join('; ') : '';
    };
}

const realmUrlOf = (facts: KeycloakFacts) => `${facts.baseUrl.replace(/\/$/, '')}/realms/${facts.realm}`;

// The realm export maps the user's email to the attribute "urn:oid:1.2.840.113549.1.9.1" (friendly
// name "email") and the username to "username" on the SAML client.
const KEYCLOAK_SAML_EMAIL_ATTRIBUTE = 'urn:oid:1.2.840.113549.1.9.1';
const KEYCLOAK_SAML_USERNAME_ATTRIBUTE = 'username';

/**
 * Settings patch that turns on the server's SAML login against the stack's Keycloak. It leaves
 * IdpURL and IdpDescriptorURL alone: the E2E stack sets both on the server itself
 * (MM_SAMLSETTINGS_IDPURL and MM_SAMLSETTINGS_IDPDESCRIPTORURL) when Keycloak is routed, and the
 * certificate file is uploaded by the CI action.
 * @param facts - how the server is registered at Keycloak
 * @param serverUrl - the Mattermost site url, used for the SAML assertion consumer service
 * @param overrides - SamlSettings to apply on top, e.g. a GuestAttribute
 * @returns a config patch for SamlSettings
 */
export const keycloakSamlPatch = (facts: KeycloakFacts, serverUrl: string, overrides: Record<string, unknown> = {}): {SamlSettings: Record<string, unknown>} => {
    return {
        SamlSettings: {
            Enable: true,
            Verify: false,
            Encrypt: false,
            SignRequest: false,
            IdpCertificateFile: facts.samlIdpCertificateFile,
            ServiceProviderIdentifier: facts.samlClientId,
            AssertionConsumerServiceURL: `${serverUrl.replace(/\/$/, '')}/login/sso/saml`,
            EmailAttribute: KEYCLOAK_SAML_EMAIL_ATTRIBUTE,
            UsernameAttribute: KEYCLOAK_SAML_USERNAME_ATTRIBUTE,
            LoginButtonText: 'SAML',
            ...overrides,
        },
    };
};

/**
 * Settings patch that points the server's OpenID login at Keycloak.
 * @param facts - where Keycloak is and how the server is registered there
 * @returns a config patch for OpenIdSettings
 */
export const keycloakOpenIdPatch = (facts: KeycloakFacts) => {
    const realmUrl = realmUrlOf(facts);
    return {
        OpenIdSettings: {
            Enable: true,
            Id: facts.oidcClientId,
            Secret: facts.oidcClientSecret,
            DiscoveryEndpoint: `${realmUrl}/.well-known/openid-configuration`,
            AuthEndpoint: `${realmUrl}/protocol/openid-connect/auth`,
            TokenEndpoint: `${realmUrl}/protocol/openid-connect/token`,
            UserAPIEndpoint: `${realmUrl}/protocol/openid-connect/userinfo`,
            Scope: 'openid profile email',
            UsePreferredUsername: true,
            ButtonText: 'Open ID',
        },
    };
};

/**
 * Follows a login from its start url until the server's complete page names the app callback.
 * @param startUrl - first url to request
 * @param credentials - the Keycloak user to sign in
 * @param scheme - the app scheme the callback must use, e.g. "mmauthbeta://"
 * @param fetchImpl - the HTTP client, replaceable in unit tests
 * @returns the callback link; it holds a session token, so callers must not log it
 */
const followLogin = async (startUrl: string, credentials: KeycloakCredentials, scheme: string, fetchImpl: FetchLike): Promise<string> => {
    const jar = new CookieJar();
    let method = 'GET';
    let url = startUrl;
    let body: string | undefined;
    let postedCredentials = false;

    /* eslint-disable no-await-in-loop -- each step depends on the previous response */
    for (let step = 0; step < MAX_STEPS; step++) {
        const headers: Record<string, string> = {};
        const cookie = jar.header(url);
        if (cookie) {
            headers.Cookie = cookie;
        }
        if (body !== undefined) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        const response = await fetchImpl(url, {method, headers, body, redirect: 'manual'});
        if (typeof response.headers.getSetCookie !== 'function') {
            // Reading the cookies any other way would lose some of them, and the login would fail later and
            // for no visible reason
            throw new Error('followLogin: this Node version cannot read every Set-Cookie header (Headers.getSetCookie is missing); use Node 20 or later');
        }
        jar.store(url, response.headers.getSetCookie());

        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location) {
            if (location.startsWith(scheme)) {
                return location;
            }
            url = new URL(location, url).toString();
            if (response.status !== 307 && response.status !== 308) {
                // 301, 302 and 303 turn the request into a GET; 307 and 308 repeat it as it was
                method = 'GET';
                body = undefined;
            }
            continue;
        }

        const html = await response.text();
        const callback = findMetaRefreshUrl(html);
        if (callback?.startsWith(scheme)) {
            return callback;
        }

        // The Keycloak form, or the page that posts the SAML response back to the server on load.
        const loginForm = parseForm(html, {id: 'kc-form-login'});
        const form = loginForm ?? parseForm(html);
        if (!form || (!loginForm && !isPostBackForm(form.fields))) {
            // Never auto-submit an arbitrary form (an error page, a consent or update-password form):
            // only the Keycloak login form and the SAML/OAuth post-back are part of the flow.
            throw new Error(`followLogin: step ${step} (status ${response.status}, host ${new URL(url).host}) is neither the login form, a post-back form nor the login complete page`);
        }
        if (loginForm && postedCredentials) {
            throw new Error('followLogin: Keycloak rejected the login for the test user');
        }
        postedCredentials ||= Boolean(loginForm);
        const fields = loginForm ? {...form.fields, username: credentials.username, password: credentials.password} : form.fields;
        method = form.method.toUpperCase();
        url = new URL(form.action || url, url).toString();
        body = new URLSearchParams(fields).toString();
        if (method === 'GET') {
            url = `${url}${url.includes('?') ? '&' : '?'}${body}`;
            body = undefined;
        }
    }
    /* eslint-enable no-await-in-loop */
    throw new Error(`followLogin: no callback after ${MAX_STEPS} steps`);
};

const defaultFetch: FetchLike = (url, init) => fetch(url, init);

/**
 * Signs in through the server's SAML mobile login against Keycloak.
 * @param serverUrl - the Mattermost site url
 * @param credentials - the Keycloak user to sign in
 * @param scheme - the app scheme, e.g. "mmauthbeta://"
 * @param fetchImpl - the HTTP client, replaceable in unit tests
 * @param options - what the app would add to the start url: its code challenge, or an invite token
 * @returns the callback link to open in the app
 */
export const getSamlMobileCallback = (serverUrl: string, credentials: KeycloakCredentials, scheme: string, fetchImpl: FetchLike = defaultFetch, options: SamlStartOptions = {}) => {
    const query = new URLSearchParams({action: 'mobile', redirect_to: `${scheme}callback`});
    if (options.codeChallenge) {
        // The server answers with a one-time login_code instead of a session token when it gets a challenge.
        query.set('state', options.state ?? '');
        query.set('code_challenge', options.codeChallenge);
        query.set('code_challenge_method', 'S256');
    }
    if (options.inviteToken) {
        query.set('t', options.inviteToken);
    }
    const start = `${serverUrl.replace(/\/$/, '')}/login/sso/saml?${query.toString()}`;
    return followLogin(start, credentials, scheme, fetchImpl);
};

/**
 * Signs in through the server's OpenID mobile login against Keycloak.
 * @param serverUrl - the Mattermost site url
 * @param credentials - the Keycloak user to sign in
 * @param scheme - the app scheme, e.g. "mmauthbeta://"
 * @param fetchImpl - the HTTP client, replaceable in unit tests
 * @returns the callback link to open in the app
 */
export const getOpenIdMobileCallback = (serverUrl: string, credentials: KeycloakCredentials, scheme: string, fetchImpl: FetchLike = defaultFetch) => {
    const start = `${serverUrl.replace(/\/$/, '')}/oauth/openid/mobile_login?redirect_to=${encodeURIComponent(`${scheme}callback`)}`;
    return followLogin(start, credentials, scheme, fetchImpl);
};
