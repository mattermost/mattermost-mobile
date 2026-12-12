// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Channel, System, Team, User} from '@support/server_api';
import {withCallbackServer} from '@support/sso_callback';
import {runAllCleanupSteps, throwIfError, type CleanupStep} from '@support/sso_cleanup';
import {pickSsoConfigSections, ssoProviderPatch} from '@support/sso_config';
import {
    getOpenIdMobileCallback,
    getSamlMobileCallback,
    keycloakOpenIdPatch,
    keycloakSamlPatch,
    type KeycloakCredentials,
    type KeycloakFacts,
    type SamlStartOptions,
} from '@support/sso_keycloak';
import {
    createKeycloakUser,
    deleteKeycloakUser,
    generateKeycloakUser,
    type KeycloakAdminConfig,
    type KeycloakUser,
} from '@support/sso_keycloak_admin';
import {addUserToTeamAndChannel} from '@support/sso_membership';
import {
    keycloakAdminPassword,
    keycloakAdminUsername,
    keycloakOidcClientId,
    keycloakOidcClientSecret,
    keycloakRealm,
    keycloakSamlClientId,
    keycloakSamlIdpCertificateFile,
    keycloakUrl,
    serverOneUrl,
    siteOneUrl,
    ssoCallbackScheme,
} from '@support/test_config';
import {Alert} from '@support/ui/component';
import {AccountScreen, ChannelListScreen, ChannelScreen, LoginScreen, SelectTeamScreen, ServerScreen, SsoScreen} from '@support/ui/screen';
import {disableSynchronization, enableSynchronization, isAndroid, isIos, tapNativeBackButton, timeouts, wait, waitForFirstPresent} from '@support/utils';
import {waitFor} from 'detox';

import {logWarn} from '../../provision/log';

export {pickSsoConfigSections, ssoProviderPatch, readSsoConfig, runAllCleanupSteps, throwIfError, type CleanupStep};

/**
 * Brings the app back to the foreground, as returning from the system browser does.
 */
export const bringAppBack = async () => {
    await device.launchApp({newInstance: false});
};

/**
 * Brings the app back after it opened the system browser, and waits until the SSO redirect screen shows.
 *
 * Detox can only query views of a resumed activity, so while the browser is in front every view lookup
 * fails with "No activities in stage RESUMED", and the app's views cannot be asserted on. The app also
 * opens the browser about a second after the SSO screen mounts (sso_authentication_with_external_browser.tsx
 * waits 1000 ms before it calls tryOpenURL), so bringing the app back straight after the tap can come
 * before the browser opens, and the browser then covers the app again. So this waits for the browser to
 * open first, and tries again when the screen does not show.
 * @param attempts - how many times to bring the app back before giving up
 */
export const returnFromBrowser = async (attempts = 3) => {
    await disableSynchronizationAfterBrowser();
    let lastError: unknown;
    /* eslint-disable no-await-in-loop -- each attempt depends on the one before */
    for (let attempt = 1; attempt <= attempts; attempt++) {
        await wait(timeouts.THREE_SEC);
        try {
            await bringAppBack();

            // waitFor, not waitForFirstPresent: a lookup against a backgrounded app has to fail, not read as "present"
            await waitFor(SsoScreen.redirectScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);
            return;
        } catch (error) {
            lastError = error;
        }
    }
    /* eslint-enable no-await-in-loop */
    throw lastError;
};

// On iOS, once the app comes back from Safari, a native timer keeps re-arming on the SSO screen, so Detox
// never sees the app idle and every synchronized waitFor/expect stalls for minutes. So synchronization stays
// off from the return until the next case starts (restoreSynchronization, from goToServerScreen).
let synchronizationOffAfterBrowser = false;

const disableSynchronizationAfterBrowser = async () => {
    if (isIos() && !synchronizationOffAfterBrowser) {
        await disableSynchronization();
        synchronizationOffAfterBrowser = true;
    }
};

const restoreSynchronization = async () => {
    if (synchronizationOffAfterBrowser) {
        await enableSynchronization();
        synchronizationOffAfterBrowser = false;
    }
};

/**
 * Best effort to leave the app in the foreground, for afterEach: a failed case can leave the system
 * browser in front, and the next case (or the next spec file) must start from the app.
 */
export const ensureAppInForeground = async () => {
    try {
        await bringAppBack();
    } catch (error) {
        logWarn(`ensureAppInForeground: could not bring the app back: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
};

/**
 * Goes back one screen with the platform's back action.
 */
export const goBack = async () => {
    if (isAndroid()) {
        await device.pressBack();
    } else {
        await tapNativeBackButton();
    }
};

/**
 * Leaves the SSO screens and the login screen until the server screen shows, so the app connects again
 * and reads the server's current login options.
 */
export const goToServerScreen = async () => {
    await restoreSynchronization();

    // What a failed case can leave in front of the SSO screens, tried in this order, each once: the system
    // browser (bring the app back), a bottom sheet such as a user profile (the back key closes it), and a
    // signed-in app on a channel or the channel list (log out).
    const recoveries = [bringAppBack, goBack, logoutFromApp];
    /* eslint-disable no-await-in-loop -- one screen at a time */
    for (let step = 0; step < 4; step++) {
        const landed = await waitForFirstPresent([

            // Topmost first: a screen can stay mounted under the one pushed over it.
            ['ssoError', SsoScreen.errorTitle],
            ['ssoSuccess', SsoScreen.successTitle],
            ['sso', SsoScreen.redirectScreen],
            ['login', LoginScreen.loginScreen],
            ['server', ServerScreen.serverScreen],
        ], timeouts.TEN_SEC);
        if (landed === 'server') {
            return;
        }
        if (!landed) {
            const recover = recoveries.shift();
            if (!recover) {
                throw new Error('goToServerScreen: no known screen is showing');
            }
            await recover();
            step--;
            continue;
        }
        await goBack();
    }
    /* eslint-enable no-await-in-loop */
    throw new Error('goToServerScreen: still not on the server screen after going back four times');
};

/**
 * Connects to a server from the server screen. The email form can be hidden by the config, so the caller
 * names what proves the login screen has loaded.
 * @param serverUrl - the server to connect to
 * @param loginReadyElement - an element of the login screen that the current config shows
 */
export const connectForSso = async (serverUrl: string, loginReadyElement: Detox.NativeElement) => {
    await goToServerScreen();
    await ServerScreen.connectToServer(serverUrl, 'Server 1', loginReadyElement);
};

/**
 * Patches the server config and fails the spec when the server refuses it, so a rejected placeholder
 * shows up as a setup error and not as a missing button.
 * @param baseUrl - the server to change
 * @param patch - the partial config to apply
 */
export const patchSsoConfig = async (baseUrl: string, patch: Record<string, unknown>) => {
    const {error} = await System.apiPatchConfig(baseUrl, patch);
    if (error) {
        throw new Error(`patchSsoConfig: the server refused the config patch: ${error.message ?? error.id ?? 'unknown error'}`);
    }
};

/** How the server is registered at Keycloak, from the variables the E2E stack exports. */
export const keycloakFacts: KeycloakFacts = {
    baseUrl: keycloakUrl,
    realm: keycloakRealm,
    samlClientId: keycloakSamlClientId,
    samlIdpCertificateFile: keycloakSamlIdpCertificateFile,
    oidcClientId: keycloakOidcClientId,
    oidcClientSecret: keycloakOidcClientSecret,
};

const keycloakAdmin: KeycloakAdminConfig = {
    baseUrl: keycloakUrl,
    realm: keycloakRealm,
    adminUsername: keycloakAdminUsername,
    adminPassword: keycloakAdminPassword,
};

/**
 * Turns on SAML against Keycloak, in external-browser mode so the specs can deliver the callback.
 * @param overrides - SamlSettings to apply on top, e.g. a GuestAttribute
 * @param otherSettings - other config sections to patch in the same request, e.g. GuestAccountsSettings
 */
export const enableKeycloakSaml = async (overrides: Record<string, unknown> = {}, otherSettings: Record<string, unknown> = {}) => {
    await patchSsoConfig(siteOneUrl, {
        ...keycloakSamlPatch(keycloakFacts, siteOneUrl, overrides),
        NativeAppSettings: {MobileExternalBrowser: true},
        ...otherSettings,
    });
};

/**
 * Turns on OpenID against Keycloak, in external-browser mode so the specs can deliver the callback.
 */
export const enableKeycloakOpenId = async () => {
    await patchSsoConfig(siteOneUrl, {
        ...keycloakOpenIdPatch(keycloakFacts),
        NativeAppSettings: {MobileExternalBrowser: true},
    });
};

/**
 * Reads the whole server config, as the admin who is logged in, and fails when the server does not give it,
 * so a spec stops before it changes anything it could not restore.
 * @param baseUrl - the server to read
 * @returns the config
 */
const readSsoConfig = async (baseUrl: string): Promise<Record<string, unknown>> => {
    const {config, error, status} = await System.apiGetConfig(baseUrl);
    throwIfError({error, status}, 'reading the server config');
    if (!config) {
        throw new Error('reading the server config returned no config');
    }

    return config;
};

/**
 * Reads the config the spec is about to change, as admin, so afterAll can put it back.
 * @returns the saved config, to give to restoreSsoConfig
 */
export const saveSsoConfig = async (): Promise<Record<string, unknown>> => {
    throwIfError(await User.apiAdminLogin(siteOneUrl), 'admin login');
    await System.apiRequireLicense(siteOneUrl);

    return readSsoConfig(siteOneUrl);
};

/**
 * Puts back the settings the SSO specs patch, as admin.
 * @param originalConfig - the config saveSsoConfig returned
 */
export const restoreSsoConfig = async (originalConfig: Record<string, unknown>) => {
    throwIfError(await User.apiAdminLogin(siteOneUrl), 'admin login');
    await patchSsoConfig(siteOneUrl, pickSsoConfigSections(originalConfig));
};

/**
 * Keeps track of the Keycloak users a test creates so its afterEach can remove them.
 * @returns create and removeAll
 */
export const trackKeycloakUsers = () => {
    const ids: string[] = [];

    return {
        create: async (prefix: string, overrides: Partial<KeycloakUser> = {}) => {
            const user = {...generateKeycloakUser(prefix), ...overrides};
            const id = await createKeycloakUser(keycloakAdmin, user);
            ids.push(id);

            return {user, id};
        },
        removeAll: async () => {
            // One failed deletion must not leave the other users behind, so every one is tried
            const steps: CleanupStep[] = ids.splice(0).map((id) => ({
                name: `delete Keycloak user ${id}`,
                run: () => deleteKeycloakUser(keycloakAdmin, id),
            }));
            await runAllCleanupSteps(steps);
        },
    };
};

/**
 * The Keycloak admin account, for specs that change a user after creating it.
 */
export const getKeycloakAdmin = (): KeycloakAdminConfig => keycloakAdmin;

/**
 * Connects to the server, taps the SSO button and returns from the browser, so the app waits for the callback.
 * @param type - the SSO type to sign in with
 */
export const startSsoLogin = async (type: 'SAML' | 'OPENID') => {
    const button = LoginScreen.getSsoButton(type);
    await connectForSso(serverOneUrl, button);
    await button.tap();

    // The browser opens in front of the app, where no view can be asserted; see returnFromBrowser
    await returnFromBrowser();
};

/**
 * Does the browser's part of an SSO login at Keycloak and opens the callback in the app. Call it after
 * startSsoLogin, so the app is already listening.
 * @param type - the SSO type
 * @param credentials - the Keycloak user
 * @param samlOptions - what the app would add to the SAML start url
 * @returns the callback link, which holds a session token: do not log it
 */
export const deliverKeycloakCallback = async (type: 'SAML' | 'OPENID', credentials: KeycloakCredentials, samlOptions?: SamlStartOptions) => {
    const hostCallbackUrl = type === 'SAML' ?
        await getSamlMobileCallback(siteOneUrl, credentials, ssoCallbackScheme, undefined, samlOptions) :
        await getOpenIdMobileCallback(siteOneUrl, credentials, ssoCallbackScheme);

    // The server reports its configured site URL as srv, which the app compares with the URL it connected with: on a
    // local Android run the host reaches the server at localhost and the emulator at 10.0.2.2.
    const callbackUrl = withCallbackServer(hostCallbackUrl, serverOneUrl);
    await device.openURL({url: callbackUrl});

    return callbackUrl;
};

/** Where a successful login ended: a real channel list, the team selection, or the placeholder shown when no team loaded. */
export type SsoLanding = 'channelList' | 'selectTeam' | 'noTeam';

/**
 * Waits for the screen a successful login ends on. The placeholder a user without a loaded team sees keeps the
 * testID of the channel list screen, so that testID cannot tell the two apart; this looks at what only one of
 * them renders:
 * - channelList: the team button of the channel list header, which only shows once a team is loaded
 * - selectTeam: the server name of the team selection screen
 * - noTeam: the "Couldn't load" placeholder, which is the one with a Retry button
 * @returns which of the three showed
 */
export const waitForSsoLanding = async (): Promise<SsoLanding> => {
    const landed = await waitForFirstPresent<SsoLanding>([
        ['channelList', ChannelListScreen.headerTeamButton],
        ['selectTeam', SelectTeamScreen.serverDisplayName],
        ['noTeam', ChannelListScreen.loadingErrorRetryButton],
    ], timeouts.ONE_MIN);
    if (!landed) {
        throw new Error('waitForSsoLanding: neither a channel list with a team, the team selection nor the no-team placeholder showed after the login');
    }

    return landed;
};

/**
 * Looks up the id of the account an SSO login created, as admin.
 * @param username - the username of the user
 * @returns the user id
 */
export const getSsoUserId = async (username: string): Promise<string> => {
    throwIfError(await User.apiAdminLogin(siteOneUrl), 'admin login');
    const result = throwIfError(await User.apiGetUserByUsername(siteOneUrl, username), `looking up ${username}`);

    return result.user.id;
};

/**
 * Gives a user an SSO login has just created a team (and a channel), so a spec does not depend on the app
 * routing a user without a team to the team selection. Whichever screen the login landed on, this ends on a
 * channel list with the team loaded:
 * - selectTeam: taps the team, and adds the user to the channel through the API when one is given
 * - noTeam: adds the user to the team and channel through the API and taps Retry
 * - channelList: nothing to do
 * @param options.landed - what waitForSsoLanding returned
 * @param options.userId - the user to add
 * @param options.teamId - the team to join
 * @param options.channelId - a channel of the team to join as well
 */
export const joinTeamAfterSsoLogin = async ({landed, userId, teamId, channelId}: {landed: SsoLanding; userId: string; teamId: string; channelId?: string}) => {
    if (landed === 'channelList') {
        return;
    }
    if (landed === 'selectTeam') {
        await SelectTeamScreen.joinTeam(teamId);
        if (channelId) {
            throwIfError(await Channel.apiAddUserToChannel(siteOneUrl, userId, channelId), 'adding the user to the channel');
        }
    } else {
        throwIfError(await User.apiAdminLogin(siteOneUrl), 'admin login');
        await addUserToTeamAndChannel({
            addUserToTeam: (user, team) => Team.apiAddUserToTeam(siteOneUrl, user, team),
            addUserToChannel: (user, channel) => Channel.apiAddUserToChannel(siteOneUrl, user, channel),
        }, {userId, teamId, channelId});

        // The app may already have noticed the membership and loaded the team, in which case Retry is gone
        const state = await waitForFirstPresent<'channelList' | 'noTeam'>([
            ['channelList', ChannelListScreen.headerTeamButton],
            ['noTeam', ChannelListScreen.loadingErrorRetryButton],
        ], timeouts.TEN_SEC);
        if (state === 'noTeam') {
            await ChannelListScreen.loadingErrorRetryButton.tap();
        }
    }
    await waitFor(ChannelListScreen.headerTeamButton).toBeVisible().withTimeout(timeouts.ONE_MIN);
};

/**
 * Signs in through Keycloak from the server screen to the first screen of a logged-in user.
 * @param type - the SSO type
 * @param credentials - the Keycloak user
 * @param teamId - the team to join when the login lands on a user without one
 * @param channelId - a channel of that team to join as well
 * @returns where the login landed (before joining the team), and the callback link (do not log it)
 */
export const signInWithKeycloak = async (type: 'SAML' | 'OPENID', credentials: KeycloakCredentials, teamId?: string, channelId?: string) => {
    await startSsoLogin(type);
    const callbackUrl = await deliverKeycloakCallback(type, credentials);
    const landed = await waitForSsoLanding();
    if (teamId && landed !== 'channelList') {
        await joinTeamAfterSsoLogin({landed, userId: await getSsoUserId(credentials.username), teamId, channelId});
    }

    return {landed, callbackUrl};
};

/**
 * Connects to the server and signs in with the email or username form, without waiting for the result.
 * @param loginId - the email, username or LDAP username to type
 * @param password - the password to type
 */
export const submitLoginForm = async (loginId: string, password: string) => {
    await connectForSso(serverOneUrl, LoginScreen.usernameInput);
    await LoginScreen.usernameInput.tap({x: 150, y: 10});
    await LoginScreen.usernameInput.replaceText(loginId);
    await LoginScreen.passwordInput.tap();
    await LoginScreen.passwordInput.replaceText(password);
    await LoginScreen.loginFormInfoText.tap();
    await LoginScreen.signinButton.tap();
};

/**
 * Logs out from wherever a logged-in user is: a channel, the channel list, the team selection, or the no-team placeholder.
 */
export const logoutFromApp = async () => {
    const inChannel = await waitForFirstPresent([['channel', ChannelScreen.channelScreen]], timeouts.TWO_SEC);
    if (inChannel) {
        await ChannelScreen.back();
    }
    const landed = await waitForSsoLanding();
    if (landed === 'channelList') {
        await AccountScreen.open();
        await AccountScreen.logout();
    } else if (landed === 'selectTeam') {
        await SelectTeamScreen.logout();
    } else {
        // The no-team placeholder has the same logout as the team selection, on the header of the channel list
        await ChannelListScreen.headerLogoutButton.tap();
        await Alert.logoutButton.tap();
        const loggedOut = await waitForFirstPresent([
            ['server', ServerScreen.serverScreen],
            ['login', LoginScreen.loginScreen],
        ], timeouts.TEN_SEC);
        if (!loggedOut) {
            throw new Error('logoutFromApp: neither the server screen nor the login screen showed after logging out');
        }
    }
};

/**
 * Turns feature flags on or off and fails the spec when the server refuses.
 * @param baseUrl - the server to change
 * @param flags - the flags to set, by name
 */
export const patchSsoFeatureFlags = async (baseUrl: string, flags: Record<string, boolean>) => {
    const {error} = await System.apiPatchFeatureFlags(baseUrl, flags);
    if (error) {
        throw new Error(`patchSsoFeatureFlags: the server refused the feature flags: ${error.message ?? error.id ?? 'unknown error'}`);
    }
};
