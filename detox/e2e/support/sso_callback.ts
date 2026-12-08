// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * Builds the link the app listens for after an external-browser SSO login.
 * @param scheme - the app's SSO redirect scheme including "://", e.g. "mmauthbeta://"
 * @param query - the query string to send, without a leading "?"
 * @returns the link to open with device.openURL
 */
export const buildSsoCallbackUrl = (scheme: string, query: string): string => {
    return `${scheme}callback?${query.replace(/^\?/, '')}`;
};
