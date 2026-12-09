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
 * Computes the S256 code challenge the server compares a code verifier against, as the app does.
 * @param verifier - a code verifier
 * @returns the base64url-encoded SHA-256 of the verifier, without padding
 */
export const s256Challenge = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');
