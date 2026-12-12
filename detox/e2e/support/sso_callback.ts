// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createHash} from 'node:crypto';

/**
 * Builds the link the app listens for after an external-browser SSO login.
 * @param scheme - the app's SSO redirect scheme including "://", e.g. "mmauthbeta://"
 * @param query - the query string to send, without a leading "?"
 * @returns the link to open with device.openURL
 */
export const buildSsoCallbackUrl = (scheme: string, query: string): string => {
    return `${scheme}callback?${query.replace(/^\?/, '')}`;
};

/**
 * Reads the query of a callback link, e.g. to keep the session token a login returned.
 * @param callbackUrl - a link built by the server's login complete page, such as "mmauthbeta://callback?MMAUTHTOKEN=t&srv=x"
 * @returns the query parameters by name; empty when the link has no query
 */
export const parseSsoCallbackQuery = (callbackUrl: string): Record<string, string> => {
    const query = callbackUrl.split('?')[1] ?? '';
    return Object.fromEntries(new URLSearchParams(query));
};

/**
 * Points the srv parameter of a callback link at the server URL the app uses, for a run where the host reaches the
 * server at another address than the emulator does. The other parameters are kept as they are, and a link without srv
 * (an older server) is returned unchanged.
 * @param callbackUrl - a link built by the server's login complete page
 * @param serverUrl - the server URL the app connected with
 * @returns the link with srv set to serverUrl
 */
export const withCallbackServer = (callbackUrl: string, serverUrl: string): string => {
    return callbackUrl.replace(/([?&]srv=)[^&]*/, (_match, prefix: string) => `${prefix}${encodeURIComponent(serverUrl)}`);
};

/**
 * Computes the S256 code challenge the server compares a code verifier against, as the app does.
 * @param verifier - a code verifier
 * @returns the base64url-encoded SHA-256 of the verifier, without padding
 */
export const s256Challenge = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');
