// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createIntl} from 'react-intl';

import {
    SIGN_IN_REFUSAL_ERROR_IDS,
    WEBSOCKET_CLOSE_SESSION_EXPIRED,
    formatSignInRefusalError,
    isKnownSignInRefusal,
    isMultiAuthPolicyEnabled,
    isSessionExpiredCloseCode,
} from './auth_refusals';

describe('utils/auth_refusals', () => {
    const intl = createIntl({locale: 'en', messages: {}});
    const flagOn: Partial<ClientConfig> = {FeatureFlagMultiAuthPolicy: 'true'};
    const flagOff: Partial<ClientConfig> = {FeatureFlagMultiAuthPolicy: 'false'};

    describe('isMultiAuthPolicyEnabled', () => {
        it('should return true only when FeatureFlagMultiAuthPolicy is "true"', () => {
            expect(isMultiAuthPolicyEnabled(flagOn)).toBe(true);
            expect(isMultiAuthPolicyEnabled(flagOff)).toBe(false);
            expect(isMultiAuthPolicyEnabled({})).toBe(false);
            expect(isMultiAuthPolicyEnabled(undefined)).toBe(false);
        });
    });

    describe('isSessionExpiredCloseCode', () => {
        it('should return true only for close code 4002 when flag is enabled', () => {
            expect(isSessionExpiredCloseCode(WEBSOCKET_CLOSE_SESSION_EXPIRED, true)).toBe(true);
            expect(isSessionExpiredCloseCode(WEBSOCKET_CLOSE_SESSION_EXPIRED, false)).toBe(false);
            expect(isSessionExpiredCloseCode(4001, true)).toBe(false);
            expect(isSessionExpiredCloseCode(1000, true)).toBe(false);
            expect(isSessionExpiredCloseCode('4002', true)).toBe(false);
        });
    });

    describe('isKnownSignInRefusal', () => {
        it.each(Array.from(SIGN_IN_REFUSAL_ERROR_IDS))('should recognize %s', (errorId) => {
            expect(isKnownSignInRefusal({server_error_id: errorId})).toBe(true);
        });

        it('should return false for unknown errors and non-objects', () => {
            expect(isKnownSignInRefusal({server_error_id: 'api.user.login.invalid_credentials_email_username'})).toBe(false);
            expect(isKnownSignInRefusal(null)).toBe(false);
            expect(isKnownSignInRefusal(undefined)).toBe(false);
        });
    });

    describe('formatSignInRefusalError', () => {
        it('should return undefined when MultiAuthPolicy flag is off', () => {
            expect(formatSignInRefusalError({
                server_error_id: 'api.user.login.session_limit_reached.app_error',
                message: 'Session limit reached.',
            }, intl, flagOff)).toBeUndefined();
        });

        it('should return unmasked server message for known refusal when flag is on', () => {
            expect(formatSignInRefusalError({
                server_error_id: 'api.user.login.session_limit_reached.app_error',
                message: 'You have reached the maximum number of active sessions.',
            }, intl, flagOn)).toBe('You have reached the maximum number of active sessions.');
        });

        it('should fall back to sign-in prompt when known refusal has empty message', () => {
            expect(formatSignInRefusalError({
                server_error_id: 'api.user.login.provider_not_allowed.app_error',
                message: '   ',
            }, intl, flagOn)).toBe('Unable to sign in. Please sign in again or contact your administrator.');
        });

        it('should return sign-in prompt fallback for unknown 403/503 refusals', () => {
            expect(formatSignInRefusalError({
                server_error_id: 'api.user.login.unknown_future_refusal.app_error',
                status_code: 403,
                message: 'Unknown refusal',
            }, intl, flagOn)).toBe('Unable to sign in. Please sign in again or contact your administrator.');

            expect(formatSignInRefusalError({
                status_code: 503,
                message: 'Policies unavailable',
            }, intl, flagOn)).toBe('Unable to sign in. Please sign in again or contact your administrator.');
        });

        it('should return sign-in prompt fallback for malformed or empty error objects without crashing', () => {
            expect(formatSignInRefusalError(null, intl, flagOn)).toBe('Unable to sign in. Please sign in again or contact your administrator.');
            expect(formatSignInRefusalError(undefined, intl, flagOn)).toBe('Unable to sign in. Please sign in again or contact your administrator.');
            expect(formatSignInRefusalError({}, intl, flagOn)).toBe('Unable to sign in. Please sign in again or contact your administrator.');
        });

        it('should return undefined for normal non-refusal login errors so existing handling runs', () => {
            expect(formatSignInRefusalError({
                server_error_id: 'api.user.login.invalid_credentials_email_username',
                status_code: 401,
                message: 'Invalid credentials',
            }, intl, flagOn)).toBeUndefined();
        });
    });
});
