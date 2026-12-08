// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {buildSsoCallbackUrl} from '@support/sso_callback';
import {ssoCallbackScheme} from '@support/test_config';
import {timeouts, waitForFirstPresent} from '@support/utils';
import {waitFor} from 'detox';

class SsoScreen {
    testID = {
        redirectScreen: 'sso.redirect_url',
        successTitle: 'mobile.oauth.success.title',
        errorTitle: 'mobile.oauth.switch_to_browser.error_title',
        errorMessage: 'mobile.oauth.switch_to_browser.error_message',
        tryAgainButton: 'mobile.oauth.try_again',
    };

    redirectScreen = element(by.id(this.testID.redirectScreen));
    successTitle = element(by.id(this.testID.successTitle));
    errorTitle = element(by.id(this.testID.errorTitle));
    errorMessage = element(by.id(this.testID.errorMessage));
    tryAgainButton = element(by.id(this.testID.tryAgainButton));

    toBeVisible = async () => {
        await waitFor(this.redirectScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);

        return this.redirectScreen;
    };

    /**
     * Sends the result of an external-browser login into the app, as the system browser would, and
     * waits for the app to react with either the success or the error screen.
     * @param query - the callback query string, e.g. "MMAUTHTOKEN=abc&MMCSRF=def&srv=https%3A%2F%2Fexample.com"
     */
    deliverCallback = async (query: string) => {
        await device.openURL({url: buildSsoCallbackUrl(ssoCallbackScheme, query)});

        const reacted = await waitForFirstPresent([
            ['success', this.successTitle],
            ['error', this.errorTitle],
        ], timeouts.TEN_SEC);
        if (!reacted) {
            throw new Error(`the app did not react to ${ssoCallbackScheme}callback; check the build's registered scheme`);
        }
    };
}

const ssoScreen = new SsoScreen();
export default ssoScreen;
