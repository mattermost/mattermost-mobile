// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Alert} from '@support/ui/component';
import {isAndroid, isIos, timeouts, wait, waitForElementToExist} from '@support/utils';
import {expect, waitFor} from 'detox';

class ServerScreen {
    testID = {
        serverScreen: 'server.screen',
        closeButton: 'close.server.button',
        headerTitleAddServer: 'server_header.title.add_server',
        headerTitleConnectToServer: 'server_header.title.connect_to_server',
        headerDescription: 'server_header.description',
        serverUrlInput: 'server_form.server_url.input',
        serverUrlInputError: 'server_form.server_url.input.error',
        serverDisplayNameInput: 'server_form.server_display_name.input',
        serverDisplayNameInputError: 'server_form.server_display_name.input.error',
        displayHelp: 'server_form.display_help',
        connectButton: 'server_form.connect.button',
        connectButtonDisabled: 'server_form.connect.button.disabled',
        advancedOptionsToggle: 'server_form.advanced_options.toggle',
        preauthSecretInput: 'server_form.preauth_secret.input',
        preauthSecretHelp: 'server_form.preauth_secret_help',
        usernameInput: 'login_form.username.input',
        usernameInputError: 'login_form.username.input.error',
    };

    serverScreen = element(by.id(this.testID.serverScreen));
    closeButton = element(by.id(this.testID.closeButton));
    headerTitleAddServer = element(by.id(this.testID.headerTitleAddServer));
    headerTitleConnectToServer = element(by.id(this.testID.headerTitleConnectToServer));
    headerDescription = element(by.id(this.testID.headerDescription));

    serverUrlInput = element(by.id(this.testID.serverUrlInput));
    serverUrlInputError = element(by.id(this.testID.serverUrlInputError));
    serverDisplayNameInput = element(by.id(this.testID.serverDisplayNameInput));
    serverDisplayNameInputError = element(by.id(this.testID.serverDisplayNameInputError));
    displayHelp = element(by.id(this.testID.displayHelp));
    connectButton = element(by.id(this.testID.connectButton));
    connectButtonDisabled = element(by.id(this.testID.connectButtonDisabled));
    advancedOptionsToggle = element(by.id(this.testID.advancedOptionsToggle));
    preauthSecretInput = element(by.id(this.testID.preauthSecretInput));
    preauthSecretHelp = element(by.id(this.testID.preauthSecretHelp));
    usernameInput = element(by.id(this.testID.usernameInput));

    toBeVisible = async () => {
        // iOS 26.2 CI: use HALF_MIN for server screen — cold launch can exceed 10s.
        const timeout = timeouts.HALF_MIN;
        await waitFor(this.serverScreen).toExist().withTimeout(timeout);
        await waitFor(this.serverUrlInput).toExist().withTimeout(timeout);

        return this.serverScreen;
    };

    /**
     * @param serverUrl - the server to connect to
     * @param serverDisplayName - its display name
     * @param loginReadyElement - what proves the login screen has loaded; the username input unless the
     * server hides the email form (SSO only)
     */
    connectToServer = async (serverUrl: string, serverDisplayName: string, loginReadyElement: Detox.NativeElement = this.usernameInput) => {
        await this.toBeVisible();
        await this.serverUrlInput.replaceText(serverUrl);
        await this.serverDisplayNameInput.replaceText(serverDisplayName);
        await this.tapConnectButton();

        if (isAndroid()) {
            await this.waitForAndroidLoginAvailable(timeouts.ONE_MIN, loginReadyElement);
        } else {
            // iOS: retry if the server returns "Cannot connect" (transient infra issue).
            // Re-entering the URL re-validates the form and re-enables the Connect button.
            const MAX_CONNECT_ATTEMPTS = 3;
            let lastError: unknown;
            /* eslint-disable no-await-in-loop -- sequential retry: each attempt must complete before deciding to retry */
            for (let attempt = 1; attempt <= MAX_CONNECT_ATTEMPTS; attempt++) {
                if (attempt > 1) {
                    await this.serverUrlInput.clearText();
                    await wait(timeouts.TWO_SEC);
                    await this.serverUrlInput.replaceText(serverUrl);
                    await wait(timeouts.ONE_SEC);
                    await this.tapConnectButton();
                }
                try {
                    await waitForElementToExist(loginReadyElement, timeouts.HALF_MIN);
                    lastError = undefined;
                    break;
                } catch (e) {
                    lastError = e;
                    if (attempt < MAX_CONNECT_ATTEMPTS) {
                        // eslint-disable-next-line no-console
                        console.warn(`[connectToServer] Attempt ${attempt}/${MAX_CONNECT_ATTEMPTS} — login form did not appear, retrying`);
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
            if (lastError) {
                throw lastError;
            }
        }

        if (isIos()) {
            await this.dismissIosNotificationsAlert();
        }
    };

    /**
     * Android: poll for the login form to be reachable, dismissing the
     * "Notifications could not be received from this server" AlertDialog as
     * soon as it appears. The dialog is a separate Window root that blocks
     * Espresso from finding views in the underlying activity, so we must
     * dismiss it before `usernameInput` becomes findable.
     */
    waitForAndroidLoginAvailable = async (timeout: number, loginReadyElement: Detox.NativeElement = this.usernameInput) => {
        const deadline = Date.now() + timeout;
        const POLL = 1000;
        const okayButton = element(by.text('Okay'));
        /* eslint-disable no-await-in-loop -- sequential probes by design */
        while (Date.now() < deadline) {
            // First: dismiss the alert if it's up (alert window steals Espresso
            // focus, so this matcher resolves against the alert window directly).
            try {
                await waitFor(Alert.notificationsCannotBeReceivedTitle).toExist().withTimeout(POLL);
                try {
                    await okayButton.tap();
                } catch {
                    // OKAY may have animated out between detection and tap — re-loop.
                }
                continue;
            } catch {
                // No alert — proceed to check the login form.
            }

            // Alert is not up. Try to find usernameInput now.
            try {
                await waitFor(loginReadyElement).toExist().withTimeout(POLL);
                return;
            } catch {
                // Login form not visible yet — loop.
            }
        }
        /* eslint-enable no-await-in-loop */

        throw new Error(`waitForAndroidLoginAvailable: login form not reachable within ${timeout}ms`);
    };

    /**
     * Dismiss the iOS "Notifications could not/cannot be received from this server"
     * alert that appears after connecting to a dev/self-hosted server without a valid
     * push notification config. iOS 26.x on iPad exposes the Okay button with label
     * "Okay" at multiple indexes (button wrapper + label), and the correct index
     * varies by device + iOS build. We tap each candidate in sequence and verify the
     * alert title disappears before claiming success, so a no-op tap on the wrong
     * element does not silently leave the alert blocking the login transition.
     */
    dismissIosNotificationsAlert = async () => {
        // Alert may not exist (e.g. push-proxy verified cleanly); early-exit the check
        // quickly so clean environments aren't penalised by retries.
        const alertTitle = element(by.label('Notifications cannot be received from this server')).atIndex(0);
        const alertTitleAlt = element(by.label('Notifications could not be received from this server')).atIndex(0);

        const alertIsPresent = async () => {
            try {
                await waitFor(alertTitle).toExist().withTimeout(timeouts.HALF_SEC);
                return true;
            } catch {
                // try alt title
            }
            try {
                await waitFor(alertTitleAlt).toExist().withTimeout(timeouts.HALF_SEC);
                return true;
            } catch {
                return false;
            }
        };

        // Short initial wait so the alert has a chance to animate in before we probe.
        try {
            await waitFor(alertTitle).toExist().withTimeout(timeouts.FOUR_SEC);
        } catch {
            try {
                await waitFor(alertTitleAlt).toExist().withTimeout(timeouts.ONE_SEC);
            } catch {
                // No alert — clean connect
                return;
            }
        }

        const strategies = [
            element(by.label('Okay')).atIndex(0),
            element(by.label('Okay')).atIndex(1),
            element(by.text('Okay')),
        ];

        /* eslint-disable no-await-in-loop -- sequential fallbacks with verification */
        for (const btn of strategies) {
            try {
                await btn.tap();

                if (!(await alertIsPresent())) {
                    return;
                }
            } catch {
                // Element not found for this strategy — try the next
            }
        }
        /* eslint-enable no-await-in-loop */
        // All strategies failed — let the caller's waitFor(username) time out
        // with a clear stack trace (better than a silent no-dismiss here).
    };

    close = async () => {
        await this.closeButton.tap();
        await expect(this.serverScreen).not.toBeVisible();
    };

    tapConnectButton = async () => {
        // The connect button swaps its testID rather than staying put and going grey:
        // server/form.tsx renders 'server_form.connect.button.disabled' while the form is
        // invalid and 'server_form.connect.button' once it is not. buttonDisabled starts
        // true (server/index.tsx) and flips in a state update after the URL is entered, so
        // tapping straight after replaceText races that update and Detox reports
        // "No elements found for MATCHER(id == server_form.connect.button)" -- which reads
        // like a missing screen but only means the button is still disabled.
        // Wait for the enabled id before tapping. (MM-T4691_5, and _6/_7 which cascade off it.)
        await waitFor(this.connectButton).toExist().withTimeout(timeouts.TEN_SEC);
        await this.connectButton.tap();
        await wait(timeouts.ONE_SEC);
    };

    toggleAdvancedOptions = async () => {
        await this.advancedOptionsToggle.tap();
        await wait(timeouts.ONE_SEC);
    };

    enterPreauthSecret = async (secret: string) => {
        // On Android, secureTextEntry={true} causes Espresso to match two native
        // views under the same testID (the ReactEditText wrapper + the inner EditText).
        // Use atIndex(0) to unambiguously target the first match and avoid the
        // "AmbiguousMatcher" failure. On iOS there is always exactly one match.
        const input = isAndroid() ? element(by.id(this.testID.preauthSecretInput)).atIndex(0) : this.preauthSecretInput;
        await waitFor(input).toExist().withTimeout(timeouts.TEN_SEC);
        await input.replaceText(secret);
    };

    connectToServerWithPreauthSecret = async (serverUrl: string, serverDisplayName: string, preauthSecret: string) => {
        await this.toBeVisible();
        await this.serverUrlInput.replaceText(serverUrl);
        await this.serverDisplayNameInput.replaceText(serverDisplayName);

        // Toggle advanced options to show preauth secret field
        await this.toggleAdvancedOptions();

        // Enter preauth secret
        await this.enterPreauthSecret(preauthSecret);

        // Connect
        await this.tapConnectButton();

        if (isAndroid()) {
            // Same routine connectToServer uses. A single dismissal attempt is not enough:
            // the push-proxy alert can animate in after the probe window, and a tap that
            // misses leaves it covering the login form.
            await this.waitForAndroidLoginAvailable(timeouts.ONE_MIN);
            return;
        }

        await this.dismissIosNotificationsAlert();

        // Wait for the login form to appear after server connection with preauth.
        await waitFor(this.usernameInput).toExist().withTimeout(timeouts.HALF_MIN);
    };
}

const serverScreen = new ServerScreen();
export default serverScreen;
