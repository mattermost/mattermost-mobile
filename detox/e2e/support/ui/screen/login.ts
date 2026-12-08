// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {serverOneUrl} from '@support/test_config';
import {ChannelListScreen, ServerScreen} from '@support/ui/screen';
import {isAndroid, isIos, reloadApp, retryWithReload, tapNativeBackButton, timeouts, wait, waitForElementToExist, waitForFirstPresent} from '@support/utils';
import {waitFor} from 'detox';

export type SsoType = 'SAML' | 'GITLAB' | 'GOOGLE' | 'OFFICE365' | 'OPENID';

// Android CI emulators can be slow after app launch — use a longer timeout.
const loginScreenTimeout = () => (isAndroid() ? timeouts.HALF_MIN : timeouts.TEN_SEC);

class LoginScreen {
    testID = {
        loginScreen: 'login.screen',
        backButton: 'navigation.header.back',
        titleLoginToAccount: 'login_options.title.login_to_account',
        titleCantLogin: 'login_options.title.cant_login',
        descriptionEnterCredentials: 'login_options.description.enter_credentials',
        descriptionSelectOption: 'login_options.description.select_option',
        descriptionNone: 'login_options.description.none',
        usernameInput: 'login_form.username.input',
        usernameInputError: 'login_form.username.input.error',
        passwordInput: 'login_form.password.input',
        passwordInputError: 'login_form.password.input.error',
        forgotPasswordButton: 'login_form.forgot_password.button',
        signinButton: 'login_form.signin.button',
        signinButtonDisabled: 'login_form.signin.button.disabled',
        loginFormInfoText: 'login_options.description.enter_credentials',
        ssoButtonPrefix: 'login.sso_button.',
    };

    loginFormInfoText = element(by.id(this.testID.loginFormInfoText));
    loginScreen = element(by.id(this.testID.loginScreen));

    // expo-router native-stack screen (login.tsx uses
    // `getLoginFlowHeaderOptions` from `@hooks/navigation_header` when not
    // root). The custom NavigationHeader's `navigation.header.back` testID
    // is NOT rendered here. iOS surfaces the chevron via
    // `accessibilityLabel="Back"`, Android via the AppCompat Toolbar's
    // default navigation-icon contentDescription "Navigate up".
    get backButton(): Detox.NativeElement {
        return isIos()? element(by.label('Back')).atIndex(0): element(by.label('Navigate up')).atIndex(0);
    }

    titleLoginToAccount = element(by.id(this.testID.titleLoginToAccount));
    titleCantLogin = element(by.id(this.testID.titleCantLogin));
    descriptionEnterCredentials = element(by.id(this.testID.descriptionEnterCredentials));
    descriptionSelectOption = element(by.id(this.testID.descriptionSelectOption));
    descriptionNone = element(by.id(this.testID.descriptionNone));

    usernameInput = element(by.id(this.testID.usernameInput));
    usernameInputError = element(by.id(this.testID.usernameInputError));
    passwordInput = element(by.id(this.testID.passwordInput));
    passwordInputError = element(by.id(this.testID.passwordInputError));
    forgotPasswordButton = element(by.id(this.testID.forgotPasswordButton));
    signinButton = element(by.id(this.testID.signinButton));
    signinButtonDisabled = element(by.id(this.testID.signinButtonDisabled));

    /**
     * @param type - the SSO type, as the app names it (the value of its Sso constants)
     * @returns the button for that SSO type
     */
    getSsoButton = (type: SsoType) => element(by.id(`${this.testID.ssoButtonPrefix}${type}`));

    /**
     * @param type - the SSO type, as the app names it
     * @returns the text of the button for that SSO type
     */
    getSsoButtonLabel = (type: SsoType) => element(by.id(`${this.testID.ssoButtonPrefix}${type}-label`));

    toBeVisible = async () => {
        const timeout = loginScreenTimeout();

        // On Android, use the polling helper instead of waitFor().toExist() to avoid
        // BridgeIdlingResource blocking when the JS bridge is still busy after
        // a cold-start (newInstance) launch or device.reloadReactNative().
        if (isAndroid()) {
            await waitForElementToExist(this.loginScreen, timeout);
            await waitForElementToExist(this.usernameInput, timeout);
        } else {
            await waitFor(this.loginScreen).toExist().withTimeout(timeout);
            await waitFor(this.usernameInput).toExist().withTimeout(timeout);
        }
        return this.loginScreen;
    };

    open = async (serverUrl: string, serverDisplayName: string) => {
        // # Open login screen
        await ServerScreen.connectToServer(serverUrl, serverDisplayName);

        return this.toBeVisible();
    };

    back = async () => {
        // Use platform-native back chevron: Android via device.pressBack-style
        // tap on the toolbar nav icon, iOS via by.label('Back'). The custom
        // NavigationHeader's testID does not exist on this screen.
        await tapNativeBackButton();
        await waitFor(this.loginScreen).not.toExist().withTimeout(timeouts.TEN_SEC);
    };

    /**
     * Login can restore the last channel (tab bar hidden). Waiting only for the
     * channel list then looks like a 60s hang, and retryWithReload hunts server.screen.
     */
    waitUntilOnChannelList = async () => {
        const timeout = isAndroid() ? timeouts.ONE_MIN : timeouts.HALF_MIN;
        const started = Date.now();
        const deadline = started + timeout;

        // Lazy require: ChannelScreen → HomeScreen → LoginScreen.

        const {ChannelScreen} = require('@support/ui/screen');

        /* eslint-disable no-await-in-loop -- poll list vs channel until one appears */
        while (Date.now() < deadline) {
            try {
                await waitForElementToExist(ChannelListScreen.channelListScreen, timeouts.TWO_SEC);
                return;
            } catch {
                // Still on login, loading, or a channel.
            }
            try {
                await waitForElementToExist(ChannelScreen.channelScreen, timeouts.TWO_SEC);
                if (isAndroid()) {
                    await device.pressBack();
                } else {
                    await ChannelScreen.back();
                }
                await waitForElementToExist(ChannelListScreen.channelListScreen, timeouts.TEN_SEC);
                return;
            } catch {
                // Not on a channel either.
            }

            try {
                await waitForElementToExist(this.loginScreen, timeouts.ONE_SEC);
                if (Date.now() - started >= timeouts.TWENTY_SEC) {
                    throw new Error('LoginScreen.waitUntilOnChannelList: still on login.screen 20s after sign-in');
                }
            } catch (error) {
                if (error instanceof Error && error.message.includes('still on login.screen')) {
                    throw error;
                }
            }

            await wait(timeouts.ONE_SEC);
        }
        /* eslint-enable no-await-in-loop */
        throw new Error('LoginScreen.waitUntilOnChannelList: neither channel list nor channel appeared');
    };

    /**
     * Waits for the login form. Logging out of the active server routes to the server screen
     * (SessionManager.onLogout), which does not connect on its own, so connect from there; otherwise
     * toBeVisible times out and retryWithReload connects only after reloading the app.
     * @param serverUrl - the server to connect to from the server screen; Server 1, as retryWithReload assumes
     * @param serverDisplayName - its display name
     * @returns the login screen element
     */
    reachLoginForm = async (serverUrl = serverOneUrl, serverDisplayName = 'Server 1') => {
        const landed = await waitForFirstPresent([
            ['login', this.loginScreen],
            ['server', ServerScreen.serverScreen],
        ], loginScreenTimeout());
        if (landed === 'server') {
            await ServerScreen.connectToServer(serverUrl, serverDisplayName);
        }
        return this.toBeVisible();
    };

    loginWithRetryIfStuck = async (user: any = {}) => {
        await this.reachLoginForm();
        await this.usernameInput.tap({x: 150, y: 10});
        await this.usernameInput.replaceText(user.newUser.email);
        await this.passwordInput.tap();
        await this.passwordInput.replaceText(user.newUser.password);
        await this.loginFormInfoText.tap();
        await this.signinButton.tap();

        await this.waitUntilOnChannelList();
    };

    login = async (user: any = {}) => {
        const maxAttempts = 3;
        let attempt = 0;
        let lastError;

        while (attempt < maxAttempts) {
            try {
                // eslint-disable-next-line no-await-in-loop
                await retryWithReload(
                    async () => {
                        return this.loginWithRetryIfStuck(user);
                    },
                    3, // retries
                    ServerScreen,
                    serverOneUrl, // serverUrl - reconnect after reload
                    'Server 1', // serverDisplayName
                );
                return;
            } catch (error) {
                lastError = error;
                attempt += 1;
                if (attempt < maxAttempts) {
                    // eslint-disable-next-line no-await-in-loop
                    await wait(timeouts.ONE_SEC);
                }
            }
        }

        throw lastError;
    };

    loginAsAdmin = async (user: any = {}) => {
        const maxAttempts = 3;
        let attempt = 0;
        let lastError;

        while (attempt < maxAttempts) {
            try {
                // eslint-disable-next-line no-await-in-loop
                await this.toBeVisible();
                // eslint-disable-next-line no-await-in-loop
                await this.usernameInput.tap({x: 150, y: 10});

                // eslint-disable-next-line no-await-in-loop
                await this.usernameInput.replaceText(user.username);
                // eslint-disable-next-line no-await-in-loop
                await this.passwordInput.tap();
                // eslint-disable-next-line no-await-in-loop
                await this.passwordInput.replaceText(user.password);
                // eslint-disable-next-line no-await-in-loop
                await this.loginFormInfoText.tap();
                // eslint-disable-next-line no-await-in-loop
                await this.signinButton.tap();

                // eslint-disable-next-line no-await-in-loop
                await this.waitUntilOnChannelList();

                // Admin users may see a "Server upgrade required" dialog when the
                // server version is older than the minimum supported. There are two
                // variants with different button text:
                //   1. unsupportedServerAdminAlert (server/index.ts) — "Dismiss" button
                //   2. GlobalEventHandler.onServerVersionChanged — "OK" button
                // On Android, native alert buttons are rendered in uppercase
                // ("DISMISS", "OK"). Try each variant to dismiss whichever appears.
                try {

                    const serverUpgradeTitle = element(by.text('Server upgrade required'));
                    // eslint-disable-next-line no-await-in-loop
                    await waitFor(serverUpgradeTitle).toBeVisible().withTimeout(timeouts.TWO_SEC);

                    // Try "Dismiss" first (unsupportedServerAdminAlert variant)
                    try {
                        const dismissBtn = isAndroid() ? element(by.text('DISMISS')) : element(by.text('Dismiss'));
                        // eslint-disable-next-line no-await-in-loop
                        await waitFor(dismissBtn).toBeVisible().withTimeout(timeouts.ONE_SEC);
                        // eslint-disable-next-line no-await-in-loop
                        await dismissBtn.tap();
                    } catch {
                        // Try "OK" (GlobalEventHandler variant)
                        try {
                            const okBtn = element(by.text('OK'));
                            // eslint-disable-next-line no-await-in-loop
                            await waitFor(okBtn).toBeVisible().withTimeout(timeouts.ONE_SEC);
                            // eslint-disable-next-line no-await-in-loop
                            await okBtn.tap();
                        } catch { /* neither button found */ }
                    }
                } catch { /* dialog not present */ }

                return;
            } catch (error) {
                lastError = error;
                attempt += 1;
                if (attempt < maxAttempts) {
                    // eslint-disable-next-line no-await-in-loop
                    await wait(timeouts.ONE_SEC);
                    // eslint-disable-next-line no-await-in-loop
                    await reloadApp();
                }
            }
        }

        throw lastError;
    };
}

const loginScreen = new LoginScreen();
export default loginScreen;
