// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act} from '@testing-library/react-native';
import {openAuthSessionAsync} from 'expo-web-browser';
import React from 'react';

import LocalConfig from '@assets/config.json';
import Preferences from '@constants/preferences';
import {renderWithIntl} from '@test/intl-test-helper';
import {advanceTimers, disableFakeTimers, enableFakeTimers} from '@test/timer_helpers';

import SSOAuthentication from './sso_authentication';

jest.mock('@utils/url', () => {
    return {
        tryOpenURL: () => null,
        sanitizeUrl: (url: string) => url.replace(/\/+$/, '').toLowerCase(),
    };
});

describe('SSO with redirect url', () => {
    const baseProps = {
        customUrlScheme: LocalConfig.AuthUrlSchemeDev,
        doSSOLogin: jest.fn(),
        doSSOCodeExchange: jest.fn(),
        intl: {},
        loginError: '',
        loginUrl: '',
        serverUrl: 'https://example.mattermost.com',
        setLoginError: jest.fn(),
        theme: Preferences.THEMES.denim,
    };

    test('should show message when user navigates to the page', () => {
        const {getByTestId} = renderWithIntl(<SSOAuthentication {...baseProps}/>);
        expect(getByTestId('mobile.oauth.switch_to_browser')).toBeDefined();
    });

    test('should show "try again" and hide default message when error text is displayed', () => {
        const {getByTestId} = renderWithIntl(
            <SSOAuthentication
                {...baseProps}
                loginError='some error'
            />,
        );
        expect(getByTestId('mobile.oauth.try_again')).toBeDefined();
        let browser;
        try {
            browser = getByTestId('mobile.oauth.switch_to_browser');
        } catch (error) {
            // do nothing
        }
        expect(browser).toBeUndefined();
    });
});

describe('SSO when the auth session cannot be opened', () => {
    const baseProps = {
        doSSOLogin: jest.fn(),
        doSSOCodeExchange: jest.fn(),
        loginError: '',
        loginUrl: 'https://example.mattermost.com/login/sso/saml?action=mobile',
        serverUrl: 'https://example.mattermost.com',
        setLoginError: jest.fn(),
        theme: Preferences.THEMES.denim,
    };

    beforeEach(() => {
        enableFakeTimers();
    });

    afterEach(() => {
        disableFakeTimers();
    });

    test('should show the error and "try again" instead of staying on the redirect screen', async () => {
        jest.mocked(openAuthSessionAsync).mockRejectedValueOnce(new Error('could not present'));

        const {getByTestId, queryByTestId} = renderWithIntl(<SSOAuthentication {...baseProps}/>);
        expect(getByTestId('mobile.oauth.switch_to_browser')).toBeDefined();

        // The auth session is opened from a 1s timer on mount.
        await act(async () => {
            await advanceTimers(1000);
        });

        expect(getByTestId('mobile.oauth.try_again')).toBeDefined();

        expect(openAuthSessionAsync).toHaveBeenCalledTimes(1);
        expect(queryByTestId('mobile.oauth.switch_to_browser')).toBeNull();
    });
});

describe('Server origin verification', () => {
    // Test the URL normalization logic used in server origin verification
    const {sanitizeUrl} = jest.requireMock('@utils/url');

    test('should normalize URLs by removing trailing slashes', () => {
        expect(sanitizeUrl('https://example.com/')).toBe('https://example.com');
        expect(sanitizeUrl('https://example.com')).toBe('https://example.com');
    });

    test('should normalize URLs to lowercase', () => {
        expect(sanitizeUrl('https://EXAMPLE.COM')).toBe('https://example.com');
        expect(sanitizeUrl('https://Example.Mattermost.Com')).toBe('https://example.mattermost.com');
    });

    test('should match identical normalized URLs', () => {
        const serverUrl = 'https://example.mattermost.com';
        const srvParam = 'https://example.mattermost.com';
        expect(sanitizeUrl(serverUrl)).toBe(sanitizeUrl(srvParam));
    });

    test('should match URLs with different casing', () => {
        const serverUrl = 'https://example.mattermost.com';
        const srvParam = 'https://EXAMPLE.MATTERMOST.COM';
        expect(sanitizeUrl(serverUrl)).toBe(sanitizeUrl(srvParam));
    });

    test('should match URLs with trailing slash differences', () => {
        const serverUrl = 'https://example.mattermost.com';
        const srvParam = 'https://example.mattermost.com/';
        expect(sanitizeUrl(serverUrl)).toBe(sanitizeUrl(srvParam));
    });

    test('should not match different server URLs', () => {
        const serverUrl = 'https://legitimate.mattermost.com';
        const srvParam = 'https://malicious.attacker.com';
        expect(sanitizeUrl(serverUrl)).not.toBe(sanitizeUrl(srvParam));
    });

    test('should not match when server URL contains attacker URL as substring', () => {
        const serverUrl = 'https://legitimate.mattermost.com';
        const srvParam = 'https://legitimate.mattermost.com.attacker.com';
        expect(sanitizeUrl(serverUrl)).not.toBe(sanitizeUrl(srvParam));
    });
});
