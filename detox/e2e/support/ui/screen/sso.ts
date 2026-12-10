// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {buildSsoCallbackUrl} from '@support/sso_callback';
import {ssoCallbackScheme} from '@support/test_config';
import {timeouts, waitForFirstPresent} from '@support/utils';
import {waitFor} from 'detox';

class SsoScreen {
    testID = {
        redirectScreen: 'sso.redirect_url',
        waitingTitle: 'mobile.oauth.switch_to_browser.title',
        successTitle: 'mobile.oauth.success.title',
        errorTitle: 'mobile.oauth.switch_to_browser.error_title',
        errorMessage: 'mobile.oauth.switch_to_browser.error_message',
        tryAgainButton: 'mobile.oauth.try_again',
    };

    redirectScreen = element(by.id(this.testID.redirectScreen));
    waitingTitle = element(by.id(this.testID.waitingTitle));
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

        // The app reacts as soon as it gets the link (the success screen shows before any server call), so
        // this only has to cover bringing the app to the front on a slow emulator.
        const reacted = await waitForFirstPresent([
            ['success', this.successTitle],
            ['error', this.errorTitle],
        ], timeouts.HALF_MIN);
        if (!reacted) {
            // Tell the two causes apart by what the app shows: still the "waiting for the browser" text means
            // the link never reached the listener, anything else means the app is busy or not in front.
            // (redirectScreen is the container of all three states, so it cannot tell them apart.)
            const stillWaiting = await waitForFirstPresent([['waiting', this.waitingTitle]], timeouts.TWO_SEC);
            throw new Error(stillWaiting ?
                `the app still shows the waiting-for-the-browser text 30 s after ${ssoCallbackScheme}callback was opened: the build probably does not register that scheme, or the link was not handled` :
                `the app showed neither the success nor the error screen within 30 s of ${ssoCallbackScheme}callback and no longer waits for the browser: the app or the emulator is slow, or another screen took over (so the scheme is probably registered)`);
        }
    };
}

const ssoScreen = new SsoScreen();
export default ssoScreen;
