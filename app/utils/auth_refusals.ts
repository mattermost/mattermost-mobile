// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {defineMessages, type IntlShape} from 'react-intl';

import {getServerError, isErrorWithMessage, isErrorWithStatusCode} from '@utils/errors';

export const WEBSOCKET_CLOSE_SESSION_EXPIRED = 4002;

export const SIGN_IN_REFUSAL_ERROR_IDS = new Set([
    'api.user.login.provider_not_allowed.app_error',
    'api.user.login.condition_refused.app_error',
    'api.user.login.mfa_method_missing.app_error',
    'api.user.login.client_not_allowed.app_error',
    'api.user.login.session_limit_reached.app_error',
    'api.user.login.emergency.not_allowed.app_error',
    'app.authentication_policy.evaluate.app_error',
    'app.authentication_policy.second_step_owed.app_error',
    'api.channel.channel_access.stronger_sign_in_required.app_error',
]);

const messages = defineMessages({
    unknownFallback: {
        id: 'login.refusal.unknown_fallback',
        defaultMessage: 'Unable to sign in. Please sign in again or contact your administrator.',
    },
});

export function isMultiAuthPolicyEnabled(config?: Partial<ClientConfig>): boolean {
    return config?.FeatureFlagMultiAuthPolicy === 'true';
}

export function isSessionExpiredCloseCode(closeCode: unknown, multiAuthPolicyEnabled: boolean): boolean {
    return multiAuthPolicyEnabled && closeCode === WEBSOCKET_CLOSE_SESSION_EXPIRED;
}

export function isKnownSignInRefusal(error: unknown): boolean {
    const serverErrorId = getServerError(error);
    return Boolean(serverErrorId && SIGN_IN_REFUSAL_ERROR_IDS.has(serverErrorId));
}

export function formatSignInRefusalError(
    error: unknown,
    intl: IntlShape,
    config?: Partial<ClientConfig>,
): string | undefined {
    if (!isMultiAuthPolicyEnabled(config)) {
        return undefined;
    }

    const fallback = intl.formatMessage(messages.unknownFallback);
    if (!error || (typeof error !== 'object' && typeof error !== 'string')) {
        return fallback;
    }

    const serverErrorId = getServerError(error);
    const trimmedMessage = isErrorWithMessage(error) ? error.message.trim() : '';

    if (serverErrorId && SIGN_IN_REFUSAL_ERROR_IDS.has(serverErrorId)) {
        return trimmedMessage || fallback;
    }

    if (isErrorWithStatusCode(error) && (error.status_code === 403 || error.status_code === 503)) {
        return fallback;
    }

    if (typeof error === 'object' && !trimmedMessage) {
        return fallback;
    }

    return undefined;
}
