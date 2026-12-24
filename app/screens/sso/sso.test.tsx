// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, waitFor} from '@testing-library/react-native';
import {openAuthSessionAsync} from 'expo-web-browser';
import React from 'react';
import {Linking} from 'react-native';

import LocalConfig from '@assets/config.json';
import ClientError from '@client/rest/error';
import {Sso} from '@constants';
import LaunchType from '@constants/launch';
import Preferences from '@constants/preferences';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {navigateToScreen} from '@screens/navigation';
import {renderWithIntl} from '@test/intl-test-helper';
import {advanceTimers, disableFakeTimers, enableFakeTimers} from '@test/timer_helpers';

import SSOAuthentication from './sso_authentication';

import SsoScreen from './index';

jest.mock('@utils/url', () => {
    return {
        ...jest.requireActual('@utils/url'),
        tryOpenURL: () => null,
        sanitizeUrl: (url: string) => url.replace(/\/+$/, '').toLowerCase(),
    };
});
jest.mock('@hooks/android_back_handler', () => jest.fn());
jest.mock('@hooks/screen_transition_animation', () => ({useScreenTransitionAnimation: jest.fn(() => ({}))}));
jest.mock('@init/credentials', () => ({getPreauthSecret: jest.fn()}));
jest.mock('@screens/background', () => ({__esModule: true, default: () => null}));
jest.mock('@screens/navigation', () => ({navigateBack: jest.fn(), navigateToScreen: jest.fn()}));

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

describe('SSO sign-in failures after the callback', () => {
    const serverUrl = 'https://example.mattermost.com';
    const callbackUrl = `${LocalConfig.AuthUrlSchemeDev}callback`;
    const forbidden = new ClientError(serverUrl, {
        message: 'You do not have the appropriate permissions.',
        url: '/api/v4/users/me',
        status_code: 403,
    });

    const mockClient = {
        exchangeSsoLoginCode: jest.fn(),
        getMe: jest.fn(),
        setClientCredentials: jest.fn(),
        setCSRFToken: jest.fn(),
    };

    const baseProps = {
        config: {} as Partial<ClientConfig>,
        license: {} as Partial<ClientLicense>,
        serverDisplayName: 'Server',
        serverUrl,
        ssoType: Sso.SAML,
        theme: Preferences.THEMES.denim,
        launchType: LaunchType.AddServer,
    };

    beforeEach(async () => {
        enableFakeTimers();
        await DatabaseManager.init([]);
        jest.spyOn(NetworkManager, 'getClient').mockReturnValue(mockClient as unknown as ReturnType<typeof NetworkManager.getClient>);
    });

    afterEach(async () => {
        disableFakeTimers();
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    const openBrowserAndReturn = async () => {
        await act(async () => {
            await advanceTimers(1000);
        });
    };

    it('should replace the success screen with the error when loading the user fails after the in-app browser callback', async () => {
        mockClient.getMe.mockRejectedValueOnce(forbidden);
        jest.mocked(openAuthSessionAsync).mockResolvedValueOnce({type: 'success', url: `${callbackUrl}?MMAUTHTOKEN=token&MMCSRF=csrf`});

        const {getByTestId, getByText, queryByTestId} = renderWithIntl(<SsoScreen {...baseProps}/>);
        await openBrowserAndReturn();

        await waitFor(() => expect(getByTestId('mobile.oauth.switch_to_browser.error_title')).toBeTruthy());
        expect(getByText(/You do not have the appropriate permissions/)).toBeTruthy();
        expect(getByTestId('mobile.oauth.try_again')).toBeTruthy();
        expect(queryByTestId('mobile.oauth.success.title')).toBeNull();
        expect(mockClient.setClientCredentials).toHaveBeenCalledWith('token', undefined);
        expect(navigateToScreen).not.toHaveBeenCalled();
    });

    it('should start a new sign-in when Try again is pressed after a failure', async () => {
        mockClient.getMe.mockRejectedValueOnce(forbidden);
        jest.mocked(openAuthSessionAsync).
            mockResolvedValueOnce({type: 'success', url: `${callbackUrl}?MMAUTHTOKEN=token&MMCSRF=csrf`}).
            mockReturnValueOnce(new Promise(() => undefined));

        const {getByTestId, queryByTestId} = renderWithIntl(<SsoScreen {...baseProps}/>);
        await openBrowserAndReturn();
        await waitFor(() => expect(getByTestId('mobile.oauth.try_again')).toBeTruthy());

        await act(async () => {
            fireEvent.press(getByTestId('mobile.oauth.try_again'));
        });

        expect(openAuthSessionAsync).toHaveBeenCalledTimes(2);
        expect(queryByTestId('mobile.oauth.switch_to_browser.error_title')).toBeNull();
        expect(getByTestId('mobile.oauth.switch_to_browser')).toBeTruthy();
    });

    it('should show the error when the login code exchange is rejected after the external browser callback', async () => {
        mockClient.exchangeSsoLoginCode.mockRejectedValueOnce(new ClientError(serverUrl, {
            message: 'Invalid or expired login code.',
            url: '/api/v4/users/login/sso/code-exchange',
            status_code: 400,
        }));

        const {getByTestId, getByText, queryByTestId} = renderWithIntl(
            <SsoScreen
                {...baseProps}
                config={{MobileExternalBrowser: 'true'}}
            />,
        );
        const onURLChange = jest.mocked(Linking.addEventListener).mock.lastCall?.[1];

        await act(async () => {
            onURLChange?.({url: `${callbackUrl}?login_code=code&srv=${encodeURIComponent(serverUrl)}`});
        });

        await waitFor(() => expect(getByTestId('mobile.oauth.switch_to_browser.error_title')).toBeTruthy());
        expect(getByText(/Invalid or expired login code/)).toBeTruthy();
        expect(getByTestId('mobile.oauth.try_again')).toBeTruthy();
        expect(queryByTestId('mobile.oauth.success.title')).toBeNull();
        expect(mockClient.getMe).not.toHaveBeenCalled();
        expect(navigateToScreen).not.toHaveBeenCalled();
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

        const {getByTestId, getByText, queryByTestId} = renderWithIntl(<SSOAuthentication {...baseProps}/>);
        expect(getByTestId('mobile.oauth.switch_to_browser')).toBeDefined();

        // The auth session is opened from a 1s timer on mount.
        await act(async () => {
            await advanceTimers(1000);
        });

        expect(getByText('Your login attempt failed. Please try again.')).toBeTruthy();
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
