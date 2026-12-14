// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {decodeHtmlEntities} from './sso_keycloak_html';

/**
 * Reads the invite token out of the guest invite email. The email's join link looks like
 * "<site>/signup_user_complete/?d=<team data>&t=<token>", the same link the web app follows.
 * @param emailBody - the text or HTML body of the invite email
 * @returns the token, or undefined when the body has no join link with one
 */
export const findInviteToken = (emailBody: string): string | undefined => {
    const link = (/signup_user_complete\/?\?[^\s"'<>)]*/i).exec(decodeHtmlEntities(emailBody))?.[0];
    return link ? (/[?&]t=([A-Za-z0-9]+)/).exec(link)?.[1] : undefined;
};
