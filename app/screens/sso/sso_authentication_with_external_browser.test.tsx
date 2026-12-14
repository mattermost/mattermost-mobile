// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {Linking} from 'react-native';

import {Sso} from '@constants';
import Preferences from '@constants/preferences';
import {act, renderWithIntl} from '@test/intl-test-helper';

import SSOAuthenticationWithExternalBrowser from './sso_authentication_with_external_browser';

jest.mock('@utils/url', () => ({
    tryOpenURL: jest.fn(),
    sanitizeUrl: (url: string) => url.replace(/\/+$/, '').toLowerCase(),
}));

describe('SSOAuthenticationWithExternalBrowser', () => {
    const baseProps = {
        doSSOLogin: jest.fn(),
        doSSOCodeExchange: jest.fn(),
        loginError: '',
        loginUrl: 'https://example.mattermost.com/login/sso/saml?action=mobile',
        serverUrl: 'https://example.mattermost.com',
        setLoginError: jest.fn(),
        theme: Preferences.THEMES.denim,
    };

    let onUrl: (event: {url: string}) => void;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(Linking, 'addEventListener').mockImplementation(((_event: 'url', listener: typeof onUrl) => {
            onUrl = listener;
            return {remove: jest.fn()};
        }) as unknown as typeof Linking.addEventListener);
    });

    it('should show the error instead of the success state when the login code exchange fails', () => {
        const {getByTestId, queryByTestId, rerender} = renderWithIntl(<SSOAuthenticationWithExternalBrowser {...baseProps}/>);

        // The browser returns a one-time login code, so the screen shows the success state
        act(() => {
            onUrl({url: `${Sso.REDIRECT_URL_SCHEME_DEV}callback?login_code=code`});
        });
        expect(getByTestId('mobile.oauth.success.title')).toBeTruthy();
        expect(baseProps.doSSOCodeExchange).toHaveBeenCalledTimes(1);

        // The exchange fails and the parent reports it
        rerender(
            <SSOAuthenticationWithExternalBrowser
                {...baseProps}
                loginError='some error'
            />,
        );

        expect(getByTestId('mobile.oauth.switch_to_browser.error_title')).toBeTruthy();
        expect(queryByTestId('mobile.oauth.success.title')).toBeNull();
    });
});
