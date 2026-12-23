// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable max-lines */

import Emm, {AuthenticationOutcome} from '@mattermost/react-native-emm';
import {isRootedExperimentalAsync} from 'expo-device';
import {AppState, DeviceEventEmitter, type AppStateStatus, type EventSubscription} from 'react-native';

import {terminateSession} from '@actions/local/session';
import {getCurrentUserLocale} from '@actions/local/user';
import {logout} from '@actions/remote/session';
import {Events} from '@constants';
import DatabaseManager from '@database/manager';
import {DEFAULT_LOCALE, getTranslations} from '@i18n';
import ManagedApp from '@init/managed_app';
import IntuneManager from '@managers/intune_manager';
import {
    IntuneConditionalLaunchBlockedReasons,
    type IntuneAuthRequiredEvent,
    type IntuneComplianceFailedEvent,
    type IntuneConditionalLaunchBlockedEvent,
    type IntuneEnrollmentChangedEvent,
    type IntuneIdentitySwitchRequiredEvent,
    type IntunePolicy,
    type IntunePolicyChangedEvent,
    type IntuneWipeRequestedEvent,
    type IntuneCompanyPortalRequiredEvent,
} from '@managers/intune_manager/types';
import {queryAllActiveServers} from '@queries/app/servers';
import {getConfig, getConfigValue, getSecurityConfig} from '@queries/servers/system';
import {getCurrentUser} from '@queries/servers/user';
import {
    messages,
    showAuthenticationInterruptedAlert,
    showAuthenticationRequiredAlert,
    showBiometricFailureAlert,
    showBiometricFailureAlertForOrganization,
    showCompanyPortalRequiredAlert,
    showConditionalAccessAlert,
    showDeviceNotTrustedAlert,
    showIdentitySwitchRequiredAlert,
    showMAMAccountMismatchAlert,
    showMAMComplianceFailedAlert,
    showMAMDeclinedAlert,
    showMAMEnrollmentFailedAlert,
    showMAMEnrollmentRequiredAlert,
    showNotSecuredAlert,
} from '@utils/alerts';
import {getFullErrorMessage} from '@utils/errors';
import {isMainActivity} from '@utils/helpers';
import {accountMatchesUser} from '@utils/intune_account';
import {isAccountChanged, isProtectionPolicyRequired} from '@utils/intune_errors';
import {logDebug, logError} from '@utils/log';
import {handleAppStateResume} from '@utils/security/app_state';
import {getAuthenticationOutcome, probeDeviceSecured} from '@utils/security/authentication';
import {AuthenticationSource, PROMPT_AUTH_AFTER} from '@utils/security/constants';
import {tryOpenURL} from '@utils/url';

type SecurityManagerServerConfig = {
    Biometrics?: boolean;
    JailbreakProtection?: boolean;
    PreventScreenCapture?: boolean;
    authenticated?: boolean;
    lastAccessed?: number;
    siteName?: string;
    intunePolicy?: IntunePolicy | null;
};

type SecurityManagerServersCollection = Record<string, SecurityManagerServerConfig>;

type AuthenticationAttemptOutcome = 'success' | 'notSecured' | 'failed' | 'interrupted';

class SecurityManagerSingleton {
    activeServer?: string;
    serverConfig: SecurityManagerServersCollection = {};
    backgroundSince = 0;
    previousAppState?: AppStateStatus;
    initialized = false;
    started = false;
    isEnrolling = false;
    isCheckingBiometrics = false;
    needsEnrollmentCheck = false;
    showingAuthRequiredAlert = false; // Prevents enrollment alert while showing auth required alert
    intunePolicySubscription?: EventSubscription;
    intuneEnrollmentSubscription?: EventSubscription;
    intuneWipeSubscription?: EventSubscription;
    intuneAuthSubscription?: EventSubscription;
    intuneBlockedSubscription?: EventSubscription;
    intuneIdentitySwitchSubscription?: EventSubscription;
    intuneComplianceFailedSubscription?: EventSubscription;
    intuneCompanyPortalSubscription?: EventSubscription;

    constructor() {
        AppState.addEventListener('change', this.onAppStateChange);
        DeviceEventEmitter.addListener(Events.ACTIVE_SERVER_CHANGED, this.setActiveServer);
        DeviceEventEmitter.addListener(Events.LICENSE_CHANGED, this.onLicenseChanged);
        DeviceEventEmitter.addListener(Events.CONFIG_CHANGED, this.onConfigChanged);

        // Setup Intune event listeners
        this.intunePolicySubscription = IntuneManager.subscribeToPolicyChanges(this.onIntunePolicyChanged);
        this.intuneEnrollmentSubscription = IntuneManager.subscribeToEnrollmentChanges(this.onEnrollmentChanged);
        this.intuneWipeSubscription = IntuneManager.subscribeToWipeRequests(this.onWipeRequested);
        this.intuneAuthSubscription = IntuneManager.subscribeToAuthRequired(this.onAuthRequired);
        this.intuneBlockedSubscription = IntuneManager.subscribeToConditionalLaunchBlocked(this.onConditionalLaunchBlocked);
        this.intuneIdentitySwitchSubscription = IntuneManager.subscribeToIdentitySwitchRequired(this.onIdentitySwitchRequired);
        this.intuneComplianceFailedSubscription = IntuneManager.subscribeToComplianceFailed(this.onComplianceFailed);
        this.intuneCompanyPortalSubscription = IntuneManager.subscribeToCompanyPortalRequired(this.onCompanyPortalRequired);
    }

    /**
     * Initializes SecurityManager by loading server configs and Intune policies
     * Should be called during app startup in app/init/app.ts
     */
    async init() {
        if (this.initialized) {
            return;
        }

        logDebug('SecurityManager: Initializing');

        const loadServerConfig = async (serverUrl: string) => {
            try {
                // Get security config from server database
                const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
                const config = await getSecurityConfig(database);

                // Get Intune policy if available
                const intunePolicy = await IntuneManager.getPolicy(serverUrl);

                // Add server to config map
                this.addServer(serverUrl, config, false, intunePolicy);
            } catch (error) {
                logError('SecurityManager: Failed to load config for server', {error});
            }
        };

        try {
            // Query all active servers from app database
            const servers = await queryAllActiveServers()?.fetch();
            if (!servers || servers.length === 0) {
                logDebug('SecurityManager: No active servers found');
                this.initialized = true;
                return;
            }

            // Retry any pending wipes that failed previously
            await this.retryPendingWipes();

            // Fetch configs and policies for all servers in parallel
            await Promise.all(servers.map((server) => loadServerConfig(server.url)));
        } catch (error) {
            logError('SecurityManager: Failed to initialize', error);
        }

        this.initialized = true;
    }

    /**
     * Start method applies security policies to the active server
     * Should be called from Home screen after rendering
     */
    async start() {
        if (this.started) {
            return;
        }

        this.started = true;
        const serverUrl = await DatabaseManager.getActiveServerUrl();
        if (!serverUrl) {
            logDebug('SecurityManager: No active server to start');
            return;
        }

        // Delegate all logic to setActiveServer
        this.setActiveServer({serverUrl});
    }

    /**
     * Cleanup event listeners (for testing or shutdown)
     */
    cleanup() {
        logDebug('SecurityManager: Cleaning up');

        this.intunePolicySubscription?.remove();
        this.intuneEnrollmentSubscription?.remove();
        this.intuneWipeSubscription?.remove();
        this.intuneAuthSubscription?.remove();
        this.intuneBlockedSubscription?.remove();
        this.intuneIdentitySwitchSubscription?.remove();
        this.intuneComplianceFailedSubscription?.remove();
        this.intuneCompanyPortalSubscription?.remove();

        this.initialized = false;
        this.serverConfig = {};
        this.activeServer = undefined;
        this.started = false;
    }

    /**
     * Handles app state changes to prompt authentication when resuming from background.
     */
    onAppStateChange = async (appState: AppStateStatus) => {
        const server = this.activeServer ?? '';
        const config = this.getServerConfig(server);

        await handleAppStateResume(appState, this, {
            isEnabled: () => {
                if (this.isAuthenticationHandledByEmm() || !config) {
                    return false;
                }

                // Intune owns the prompt when it requires a PIN.
                if (config.intunePolicy?.isPINRequired) {
                    return false;
                }

                return Boolean(config.Biometrics) && isMainActivity();
            },
            isGateOpen: () => this.isCheckingBiometrics,
            shouldBlock: () => this.isDeviceJailbroken(server),
            authenticate: () => this.authenticateWithBiometrics(server),
            promptWhenNotExpired: false,
            source: AuthenticationSource.SecurityManager,
        });
    };

    /**
     * Handles config changes from app
     */
    onConfigChanged = async (event: {serverUrl: string; config: SecurityClientConfig}) => {
        const {serverUrl, config} = event;
        logDebug('SecurityManager: Config changed');

        // Update server config
        const existingConfig = this.serverConfig[serverUrl] || {};
        const wasBiometricsEnabled = Boolean(existingConfig.Biometrics);
        const nextBiometricsEnabled = config.MobileEnableBiometrics === 'true';
        const intunePolicy = await IntuneManager.getPolicy(serverUrl);

        this.serverConfig[serverUrl] = {
            ...existingConfig,
            siteName: config.SiteName,
            Biometrics: nextBiometricsEnabled,
            JailbreakProtection: config.MobileJailbreakProtection === 'true',
            PreventScreenCapture: config.MobilePreventScreenCapture === 'true',
            authenticated: nextBiometricsEnabled ? (existingConfig.authenticated ?? false) : false,
            intunePolicy,
        };

        if (serverUrl === this.activeServer) {
            // If biometric auth is in progress, defer enrollment check
            if (this.isCheckingBiometrics) {
                logDebug('SecurityManager: Biometric auth in progress, deferring enrollment check');
                this.needsEnrollmentCheck = true;
                return;
            }

            // Check if MAM enrollment needed (method handles all checks internally)
            const enrollmentOk = await this.ensureMAMEnrollmentForActiveServer(serverUrl);

            // Only set screen capture policy if enrollment wasn't needed/succeeded
            if (enrollmentOk && !this.isEnrolling) {
                await IntuneManager.setCurrentIdentity(serverUrl);
                this.setScreenCapturePolicy(serverUrl);

                if (!wasBiometricsEnabled && nextBiometricsEnabled && !this.isCheckingBiometrics && !this.showingAuthRequiredAlert) {
                    const isJailbroken = await this.isDeviceJailbroken(serverUrl);
                    if (isJailbroken) {
                        return;
                    }
                    await this.authenticateWithBiometricsIfNeeded(serverUrl);
                }
            }
        }
    };

    onLicenseChanged = async (event: {serverUrl: string; license: ClientLicense}) => {
        const {serverUrl, license} = event;

        logDebug('SecurityManager: License changed', {isLicensed: license.IsLicensed, sku: license.SkuShortName});

        this.serverConfig[serverUrl] = this.serverConfig[serverUrl] || {};

        const intunePolicy = await IntuneManager.getPolicy(serverUrl);
        this.serverConfig[serverUrl].intunePolicy = intunePolicy;

        if (serverUrl === this.activeServer) {
            // Check if MAM enrollment needed (method handles all checks internally)
            const enrollmentOk = await this.ensureMAMEnrollmentForActiveServer(serverUrl);

            if (enrollmentOk && !this.isEnrolling) {
                await IntuneManager.setCurrentIdentity(serverUrl);
                this.setScreenCapturePolicy(serverUrl);
            }
        }
    };

    /**
     * Handles Intune policy changes from IntuneManager
     */
    onIntunePolicyChanged = (event: IntunePolicyChangedEvent) => {
        if (!this.initialized) {
            return;
        }

        const {changed, removed, policy, serverUrls} = event;

        // Update cached Intune policies for affected servers
        for (const serverUrl of serverUrls) {
            if (!this.serverConfig[serverUrl]) {
                this.serverConfig[serverUrl] = {};
            }

            if (removed) {
                this.serverConfig[serverUrl].intunePolicy = null;
            } else if (changed && policy) {
                this.serverConfig[serverUrl].intunePolicy = policy;
            }
        }

        // Only re-apply policies if the active server is affected
        if (this.activeServer && serverUrls.includes(this.activeServer)) {
            this.setScreenCapturePolicy(this.activeServer);
        }
    };

    /**
     * Handles enrollment status changes from Intune SDK
     */
    onEnrollmentChanged = (event: IntuneEnrollmentChangedEvent) => {
        const {enrolled, reason, serverUrls} = event;

        logDebug('SecurityManager: Enrollment changed', {enrolled, reason});

        if (enrolled) {
            // Successful enrollment
            this.handleEnrollmentSuccess(serverUrls);
        } else {
            // Unenrollment - remove intunePolicy from affected servers
            this.handleUnenrollment(serverUrls, reason);
        }
    };

    /**
     * Handles selective wipe requests from Intune SDK
     */
    onWipeRequested = async (event: IntuneWipeRequestedEvent) => {
        const {oid, serverUrls} = event;

        logDebug('SecurityManager: Wipe requested', {serverCount: serverUrls.length});

        let success = true;

        // Wipe non-active servers
        for await (const serverUrl of serverUrls) {
            if (serverUrl === this.activeServer) {
                // We do this one last to avoid issues with active server changes
                continue;
            }

            const wipeSuccess = await this.performSelectiveWipe(serverUrl, true);
            if (!wipeSuccess) {
                success = false;
            }
            this.removeServer(serverUrl);
        }

        // Finally wipe active server if needed
        if (this.activeServer && serverUrls.includes(this.activeServer)) {
            const wipeSuccess = await this.performSelectiveWipe(this.activeServer, false);
            if (!wipeSuccess) {
                success = false;
            }
            this.removeServer(this.activeServer);
        }

        // Cleanup storage and MSAL account after all wipes complete
        IntuneManager.cleanupAfterWipe(oid);

        // Report completion status to native (clears pending state if successful)
        IntuneManager.reportWipeComplete(oid, success);
    };

    /**
     * Handles authentication required events from Intune SDK
     */
    onAuthRequired = async (event: IntuneAuthRequiredEvent) => {
        const {oid, serverUrls, reason} = event;

        logDebug('SecurityManager: Auth required', {serverCount: serverUrls.length, reason});

        // Set flag to prevent enrollment alert from showing while auth required alert is shown
        this.showingAuthRequiredAlert = true;

        Emm.applyBlurEffect(0.5);

        const locale = await getCurrentUserLocale(serverUrls[0]);
        showAuthenticationRequiredAlert(reason, locale, () => {
            this.onWipeRequested({oid, serverUrls});
            Emm.removeBlurEffect();

            // Clear flag when alert is dismissed
            this.showingAuthRequiredAlert = false;
        });
    };

    /**
     * Handles conditional launch blocked events from Intune SDK
     */
    onConditionalLaunchBlocked = async (event: IntuneConditionalLaunchBlockedEvent) => {
        const {oid, reason, serverUrls} = event;

        logDebug('SecurityManager: Conditional launch blocked', {reason, serverCount: serverUrls.length});

        if (reason === IntuneConditionalLaunchBlockedReasons.LAUNCH_BLOCKED) {
            // Conditional launch policy blocked (OS version, jailbreak, threat level)
            // Trigger selective wipe of managed data
            Emm.applyBlurEffect(0.5);

            const locale = await getCurrentUserLocale(serverUrls[0]);
            showConditionalAccessAlert(locale, () => {
                this.onWipeRequested({oid, serverUrls});
                Emm.removeBlurEffect();
            });
        } else if (reason === IntuneConditionalLaunchBlockedReasons.LAUNCH_CANCELED) {
            // User canceled conditional launch (dismissed PIN/auth prompt)
            // Allow retry with biometric prompt
            await new Promise((resolve) => setTimeout(resolve, 250));
            Emm.applyBlurEffect(0.5);

            const locale = await getCurrentUserLocale(serverUrls[0]);

            await showBiometricFailureAlertForOrganization(serverUrls[0], locale, async () => {
                Emm.removeBlurEffect();

                // Retry by setting current identity again
                await IntuneManager.setCurrentIdentity(serverUrls[0]);
            });
        }
    };

    /**
     * Handles identity switch required events from Intune SDK
     */
    onIdentitySwitchRequired = async (event: IntuneIdentitySwitchRequiredEvent) => {
        const {oid, reason, serverUrls} = event;

        logDebug('SecurityManager: Identity switch required', {reason, serverCount: serverUrls.length});

        Emm.applyBlurEffect(0.5);

        const locale = await getCurrentUserLocale(serverUrls[0]);
        showIdentitySwitchRequiredAlert(locale, () => {
            this.onWipeRequested({oid, serverUrls});
            Emm.removeBlurEffect();
        });
    };

    /**
     * Handle Company Portal required event
     * Shows alert with option to go to Play Store/App Store or logout
     */
    onCompanyPortalRequired = (event: IntuneCompanyPortalRequiredEvent) => {
        const {serverUrls} = event;

        const portalRequired = async () => {
            logDebug('SecurityManager: Company Portal required', {serverCount: serverUrls.length});

            const locale = await getCurrentUserLocale(serverUrls[0]);
            const companyPortalUrl = 'https://play.google.com/store/apps/details?id=com.microsoft.windowsintune.companyportal';

            Emm.applyBlurEffect(0.5);
            showCompanyPortalRequiredAlert(
                locale,
                () => {
                    // User chose to go to store - open Company Portal in Play Store
                    tryOpenURL(
                        companyPortalUrl,
                        (error) => {
                            logError('SecurityManager: Could not open Company Portal', error);
                            portalRequired();
                        },
                        () => {
                            Emm.exitApp();
                        },
                    );
                },
                async () => {
                    // User cancelled - logout from all affected servers
                    await Promise.all(serverUrls.map((serverUrl) => logout(serverUrl, undefined, {skipServerLogout: false, skipAlert: true})));

                    Emm.removeBlurEffect();
                },
            );
        };

        // Give some time in case the app is transitioning from another screen
        setTimeout(portalRequired, 500);
    };

    /**
     * Handles MAM compliance failures from Intune SDK (post-enrollment check).
     * Triggered when CA policy is applied after user is already enrolled.
     */
    onComplianceFailed = async (event: IntuneComplianceFailedEvent) => {
        const {oid, serverUrls, reason, errorTitle, errorMessage} = event;

        logDebug('SecurityManager: Compliance failed', {reason, serverCount: serverUrls.length});

        Emm.enableBlurScreen(true);
        Emm.applyBlurEffect(20);
        this.onWipeRequested({oid, serverUrls});

        const locale = serverUrls.length > 0 ? await getCurrentUserLocale(serverUrls[0]) : undefined;
        showMAMComplianceFailedAlert(errorTitle, errorMessage, reason, locale, () => {
            Emm.removeBlurEffect();
            Emm.enableBlurScreen(false);
        });
    };

    /**
     * Checks if EMM is already enabled and setup
     * to handle biometric / passcode authentication.
     */
    isAuthenticationHandledByEmm = () => {
        return ManagedApp.enabled && ManagedApp.inAppPinCode;
    };

    /**
     * Checks if EMM is already enabled and setup
     * to handle jailbreak protection.
     */
    isJalbreakProtectionHandledByEmm = () => {
        return ManagedApp.enabled && ManagedApp.cacheConfig?.jailbreakProtection === 'true';
    };

    /**
     * Checks if EMM is already enabled and setup
     * to handle screenshot protection.
     */
    isScreenshotProtectionHandledByEmm = () => {
        return ManagedApp.enabled && ManagedApp.cacheConfig?.blurApplicationScreen === 'true';
    };

    /**
     * Get the configuration of a server to prevent screenshots.
     * MAM policy takes precedence over server config.
     */
    isScreenCapturePrevented = (server: string) => {
        const config = this.getServerConfig(server);
        if (!config) {
            return false;
        }

        // Check Intune MAM policy first - MAM always wins
        if (config.intunePolicy?.isScreenCaptureAllowed === false) {
            // MAM explicitly disallows screen capture, so server policy doesn't apply
            return false;
        }

        // Fall back to server config if no MAM policy applies
        return config.PreventScreenCapture == null ? false : config.PreventScreenCapture;
    };

    /**
     * Checks if the device is Jailbroken or Rooted.
     * Skips check if MAM controls jailbreak detection.
     */
    isDeviceJailbroken = async (server: string, siteName?: string) => {
        if (this.isJalbreakProtectionHandledByEmm()) {
            return false;
        }

        const config = this.getServerConfig(server);
        if (!config && !siteName) {
            return false;
        }

        // Skip check if MAM policy is active - MAM handles jailbreak detection
        if (config?.intunePolicy != null) {
            return false;
        }

        // Fall back to server config if MAM doesn't control jailbreak detection
        if (config?.JailbreakProtection || siteName) {
            const isRooted = await isRootedExperimentalAsync();
            if (isRooted) {
                showDeviceNotTrustedAlert(server, siteName, DEFAULT_LOCALE);
                return true;
            }
        }

        return false;
    };

    /**
     * Add the config for a server.
     */
    addServer = async (server: string, config?: SecurityClientConfig, authenticated = false, intunePolicy: IntunePolicy | null = null) => {
        const mobileConfig: SecurityManagerServerConfig = {
            siteName: config?.SiteName,
            Biometrics: config?.MobileEnableBiometrics === 'true',
            JailbreakProtection: config?.MobileJailbreakProtection === 'true',
            PreventScreenCapture: config?.MobilePreventScreenCapture === 'true',
            authenticated,
            intunePolicy,
        };

        this.serverConfig[server] = mobileConfig;
    };

    /**
     * Removes a configured server, to be called on logout.
     */
    removeServer = async (server: string) => {
        delete this.serverConfig[server];
        if (server === this.activeServer) {
            this.initialized = false;
            this.activeServer = undefined;
            this.setScreenCapturePolicy('');
        }
    };

    /**
     * Get the configuration of a server.
     */
    getServerConfig = (server: string): SecurityManagerServerConfig| undefined => {
        return this.serverConfig[server];
    };

    /**
     * Ensures MAM enrollment for a server that requires it.
     * Shows alert with blur screen and performs enrollment via direct IntuneManager calls.
     *
     * @param serverUrl - Server URL to check and enroll
     * @returns Promise<boolean> - true if enrollment OK, false if failed/declined
     */
    async ensureMAMEnrollmentForActiveServer(serverUrl: string): Promise<boolean> {
        // Check if already enrolling to prevent race conditions
        if (this.isEnrolling) {
            logDebug('ensureMAMEnrollment: Already enrolling, skipping');
            return true;
        }

        // Skip enrollment check if auth required alert is being shown
        // This prevents enrollment alert from appearing while handling auth failures
        if (this.showingAuthRequiredAlert) {
            logDebug('ensureMAMEnrollment: Auth required alert showing, skipping enrollment check');
            return true;
        }

        // Check if Intune MAM is enabled
        const isIntuneEnabled = await IntuneManager.isIntuneMAMEnabledForServer(serverUrl);
        if (!isIntuneEnabled) {
            return true;
        }

        // Check if already enrolled
        const isManaged = IntuneManager.isManagedServer(serverUrl);
        if (isManaged) {
            return true;
        }

        // Get server config and current user
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const currentUser = await getCurrentUser(database);
        const authService = await getConfigValue(database, 'IntuneAuthService');

        // Check if current user is not using SSO entra login, skip enrollment
        if (currentUser && currentUser.authService.toLocaleLowerCase() !== authService?.toLocaleLowerCase()) {
            return true;
        }

        const config = await getConfig(database);
        const intuneScope = config.IntuneScope;

        if (!intuneScope) {
            logError('ensureMAMEnrollment: IntuneScope not configured');
            return false;
        }

        // Set enrolling flag and apply blur
        this.isEnrolling = true;

        // Get site name and locale for alerts
        const siteName = this.serverConfig[serverUrl]?.siteName;
        const locale = await getCurrentUserLocale(serverUrl);

        // Show alert and handle enrollment
        return new Promise(async (resolve) => {
            logDebug('ensureMAMEnrollment: Enrollment required', {serverUrl});

            Emm.applyBlurEffect(0.5);

            // Give time for blur effect to apply
            await new Promise((resolveEffect) => setTimeout(resolveEffect, 250));

            const beforeExit = () => {
                // Always clear enrolling flag and remove blur
                this.isEnrolling = false;
                Emm.removeBlurEffect();
                this.setScreenCapturePolicy(serverUrl);
            };

            const endSession = () => {
                logout(serverUrl, undefined, {removeServer: false, skipAlert: true});
                beforeExit();
                resolve(false);
            };

            const handleEnrollment = async () => {
                try {
                    const tokens = await IntuneManager.login(serverUrl, [intuneScope]);
                    const enrolledOid = IntuneManager.getOid(serverUrl);
                    const isEnrolledAccount = !enrolledOid || enrolledOid.toLowerCase() === tokens.identity.oid.toLowerCase();
                    const isSignedInUser = !currentUser?.email || accountMatchesUser(currentUser.email, tokens.identity, tokens.idToken);
                    if (!isEnrolledAccount || !isSignedInUser) {
                        logDebug('ensureMAMEnrollment: Selected account differs from the signed-in account');
                        showMAMAccountMismatchAlert(locale, handleEnrollment, endSession);
                        return;
                    }

                    const outcome = await IntuneManager.enrollAndWait(serverUrl, tokens.identity);

                    if (outcome === 'not_protected' || outcome === 'not_licensed') {
                        logDebug('ensureMAMEnrollment: Access denied', {outcome});
                        await showMAMEnrollmentFailedAlert(locale, endSession, undefined, outcome);
                        return;
                    }

                    if (outcome !== 'enrolled') {
                        logError('ensureMAMEnrollment: Enrollment did not complete', outcome);
                        await showMAMEnrollmentFailedAlert(locale, endSession, handleEnrollment);
                        return;
                    }

                    logDebug('ensureMAMEnrollment: Enrollment successful');
                    beforeExit();
                    resolve(true);
                } catch (error) {
                    logError('ensureMAMEnrollment: Failed', error);
                    if (isAccountChanged(error)) {
                        showMAMAccountMismatchAlert(locale, handleEnrollment, endSession);
                        return;
                    }
                    if (isProtectionPolicyRequired(error)) {
                        await showMAMEnrollmentFailedAlert(locale, endSession, undefined, 'not_protected');
                        return;
                    }
                    await showMAMEnrollmentFailedAlert(locale, endSession, handleEnrollment);
                }
            };

            const handleCancel = () => {
                logDebug('ensureMAMEnrollment: User declined enrollment');

                // Show declined alert with retry option
                showMAMDeclinedAlert(serverUrl, siteName, locale, () => {
                    beforeExit();
                    resolve(false);
                }, handleEnrollment);
            };

            // Show enrollment required alert
            showMAMEnrollmentRequiredAlert(siteName, locale, handleEnrollment, handleCancel);
        });
    }

    /**
     * Switches the active server and applies security policies.
     * Called via ACTIVE_SERVER_CHANGED event or directly.
     *
     * @param serverUrl - Server URL to activate
     * @param options - Optional skip flags for certain checks
     */
    setActiveServer = async ({serverUrl, options}: {serverUrl: string; options?: ActiveServerOptions}) => {
        const opts = options || {};

        // Set Intune identity
        await IntuneManager.setCurrentIdentity(serverUrl);
        if (this.activeServer === serverUrl && !opts.forceSwitch) {
            // active server is not changing, so no need to do anything here
            return;
        }

        // Update active server tracking
        if (this.activeServer && this.serverConfig[this.activeServer]) {
            this.serverConfig[this.activeServer].lastAccessed = Date.now();
        }

        if (!this.serverConfig[serverUrl]) {
            return;
        }

        this.activeServer = serverUrl;
        this.serverConfig[serverUrl].lastAccessed = Date.now();
        this.setScreenCapturePolicy(serverUrl);

        // Security checks (moved from start() method)
        // Order matters: MAM enrollment first, then jailbreak, then biometrics
        // This way we only check jailbreak/biometrics if user doesn't need to enroll

        // 1. Check MAM enrollment requirement (IMPORTANT: do not skip without explicit flag)
        if (!opts.skipMAMEnrollmentCheck) {
            const enrollmentOk = await this.ensureMAMEnrollmentForActiveServer(serverUrl);
            if (!enrollmentOk || this.isEnrolling) {
                return;
            }
        }

        // 2. Check jailbreak protection
        if (!opts.skipJailbreakCheck) {
            const isJailbroken = await this.isDeviceJailbroken(serverUrl);
            if (isJailbroken) {
                return;
            }
        }

        // 3. Check biometric authentication
        if (!opts.skipBiometricCheck) {
            await this.authenticateWithBiometricsIfNeeded(serverUrl);
        }
    };

    /**
     * Determines if biometric authentication should be prompted.
     * MAM policy takes precedence over server config.
     */
    authenticateWithBiometricsIfNeeded = async (server: string) => {
        if (this.isAuthenticationHandledByEmm()) {
            return true;
        }

        const config = this.getServerConfig(server);
        if (!config) {
            return true;
        }

        // Check Intune MAM policy first - if MAM requires PIN, skip server config
        if (config.intunePolicy?.isPINRequired === true) {
            return true;
        }

        // Fall back to server config if MAM doesn't require PIN
        if (config?.Biometrics) {
            const lastAccessed = config?.lastAccessed ?? 0;
            const timeSinceLastAccessed = Date.now() - lastAccessed;
            if (timeSinceLastAccessed >= PROMPT_AUTH_AFTER || config.authenticated === false) {
                return this.authenticateWithBiometrics(server);
            }
        }

        return true;
    };

    private shouldBlurOnAuthenticate = (server: string) => {
        return server === this.activeServer && this.isScreenCapturePrevented(server);
    };

    /**
     * Runs one attempt at both gates: is the device secured, then authenticate.
     */
    private runAuthenticationAttempt = async (
        server: string,
        config: SecurityManagerServerConfig | undefined,
        siteName: string | undefined,
        locale: string,
    ): Promise<AuthenticationAttemptOutcome> => {
        const secured = await probeDeviceSecured(AuthenticationSource.SecurityManager);
        if (secured === 'notSecured' && config) {
            config.authenticated = false;
        }
        if (secured !== 'secured') {
            return secured;
        }

        const translations = getTranslations(locale);

        try {
            await Emm.authenticate({
                reason: translations[messages.securedBy.id].replace('{vendor}', siteName || config?.siteName || 'Mattermost'),
                fallback: true,
                supressEnterPassword: false,
                blurOnAuthenticate: this.shouldBlurOnAuthenticate(server),
            });

            if (config) {
                config.authenticated = true;
            }

            return 'success';
        } catch (error) {
            const outcome = getAuthenticationOutcome(error);

            // Anything other than success leaves the user unauthenticated, so later entry
            // points must re-prompt even inside the lastAccessed window.
            if (config) {
                config.authenticated = false;
            }

            logDebug('SecurityManager: Authentication attempt did not succeed', {outcome, reason: getFullErrorMessage(error)});

            return outcome === AuthenticationOutcome.Failed ? 'failed' : 'interrupted';
        }
    };

    private runDeferredEnrollmentCheck = async (server: string) => {
        if (!this.needsEnrollmentCheck) {
            return;
        }

        this.needsEnrollmentCheck = false;
        logDebug('SecurityManager: Triggering deferred enrollment check');
        const enrollmentOk = await this.ensureMAMEnrollmentForActiveServer(server);

        if (enrollmentOk && !this.isEnrolling) {
            await IntuneManager.setCurrentIdentity(server);
            this.setScreenCapturePolicy(server);
        }
    };

    /**
     * Handles biometric authentication.
     */
    authenticateWithBiometrics = async (server: string, siteName?: string) => {
        if (this.isCheckingBiometrics) {
            logDebug('SecurityManager: Biometric check already in progress, skipping');
            return true;
        }

        if (this.isAuthenticationHandledByEmm()) {
            return true;
        }

        const config = this.getServerConfig(server);
        if (!config && !siteName) {
            return true;
        }

        // Check Intune MAM policy first - if MAM requires PIN, skip server config
        if (config?.intunePolicy?.isPINRequired === true) {
            return true;
        }

        this.isCheckingBiometrics = true;

        const locale = DEFAULT_LOCALE;

        try {
            // Unbounded: every iteration needs a Retry tap, and the only alternative on a
            // final attempt would be logging out a user who never failed to authenticate.
            /* eslint-disable no-await-in-loop */
            for (;;) {
                const outcome = await this.runAuthenticationAttempt(server, config, siteName, locale);

                if (outcome === 'success') {
                    this.backgroundSince = 0;
                    this.isCheckingBiometrics = false;
                    await this.runDeferredEnrollmentCheck(server);
                    return true;
                }

                // Alerts resolve only on a button press, so the gate stays open while one
                // is on screen.
                if (outcome === 'notSecured') {
                    await showNotSecuredAlert(server, siteName, locale);
                    this.isCheckingBiometrics = false;
                    return false;
                }

                if (outcome === 'failed') {
                    await showBiometricFailureAlert(server, this.shouldBlurOnAuthenticate(server), siteName, locale);
                    this.isCheckingBiometrics = false;
                    return false;
                }

                const choice = await showAuthenticationInterruptedAlert(server, siteName || config?.siteName, locale);
                if (choice !== 'retry') {
                    this.isCheckingBiometrics = false;
                    return false;
                }
            }
        } catch (error) {
            // Never leave the gate latched, or every future prompt is blocked.
            this.isCheckingBiometrics = false;
            logError('SecurityManager.authenticateWithBiometrics', getFullErrorMessage(error));
            return false;
        }
    };

    /**
     * Sets the screen capture policy for the given server.
     */
    setScreenCapturePolicy = (server: string) => {
        if (this.isScreenshotProtectionHandledByEmm()) {
            return;
        }

        Emm.enableBlurScreen(this.isScreenCapturePrevented(server));
    };

    /**
     * Checks if saving to a location is allowed by Intune policy.
     */
    canSaveToLocation = (serverUrl: string, location: keyof IntunePolicy['allowedSaveLocations']) => {
        const policy = this.serverConfig[serverUrl]?.intunePolicy;
        if (!policy) {
            return true;
        }

        return policy.allowedSaveLocations[location];
    };

    // ============================================================================
    // Helper Methods for Intune Event Handling
    // ============================================================================

    /**
     * Handle successful enrollment
     */
    private handleEnrollmentSuccess = async (serverUrls: string[]) => {
        logDebug('SecurityManager: Handling enrollment success', {serverCount: serverUrls.length});

        // Fetch policy for first server (all servers for same identity share policy)
        const policy = await IntuneManager.getPolicy(serverUrls[0]);

        // Update policy for all affected servers
        for (const serverUrl of serverUrls) {
            if (!this.serverConfig[serverUrl]) {
                this.serverConfig[serverUrl] = {};
            }
            this.serverConfig[serverUrl].intunePolicy = policy;
        }

        // Set current identity if any affected server is active
        const currentServer = await DatabaseManager.getActiveServerUrl();
        if (currentServer && serverUrls.includes(currentServer)) {
            await IntuneManager.setCurrentIdentity(currentServer);
            this.setScreenCapturePolicy(currentServer);
        }
    };

    /**
     * Handle unenrollment - remove intunePolicy from affected servers
     */
    private handleUnenrollment = async (serverUrls: string[], reason?: string) => {
        logDebug('SecurityManager: Handling unenrollment', {serverCount: serverUrls.length, reason});

        // Remove intunePolicy from all affected servers
        for (const serverUrl of serverUrls) {
            if (this.serverConfig[serverUrl]) {
                this.serverConfig[serverUrl].intunePolicy = null;
            }
        }

        // Re-apply policies if the active server is affected
        const currentServer = await DatabaseManager.getActiveServerUrl();
        if (currentServer && serverUrls.includes(currentServer)) {
            this.setScreenCapturePolicy(currentServer);
        }
    };

    /**
     * Perform selective wipe for affected servers
     * @returns true if wipe succeeded, false if it failed
     */
    private performSelectiveWipe = async (serverUrl: string, skipEvents: boolean): Promise<boolean> => {
        // Try to logout from server (skip alert dialog for automated wipes)
        await logout(serverUrl, undefined, {skipServerLogout: false, skipEvents, skipAlert: true});

        // Always call terminateSession to clean up local data (even if server logout failed)
        if (skipEvents) {
            const result = await terminateSession(serverUrl, false);
            if (result.error) {
                logError('SecurityManager: terminateSession failed', {errors: result.error});
                return false;
            }
        }

        logDebug('SecurityManager: Server wiped successfully');
        return true;
    };

    /**
     * Retry any pending wipes that failed in a previous app session
     */
    private retryPendingWipes = async () => {
        const pendingWipes = IntuneManager.getPendingWipes();
        if (pendingWipes.length === 0) {
            return;
        }

        logDebug('SecurityManager: Retrying pending wipes', {count: pendingWipes.length});

        for await (const wipe of pendingWipes) {
            const {oid, serverUrls} = wipe;

            // Retry wipe for each server
            const results = await Promise.all(
                serverUrls.map((serverUrl) => this.performSelectiveWipe(serverUrl, true)),
            );

            // Check if all wipes succeeded
            const success = results.every((result) => result === true);
            if (success) {
                IntuneManager.cleanupAfterWipe(oid);
            }

            // Report completion status (clears pending state if successful)
            IntuneManager.reportWipeComplete(oid, success);
        }
    };
}

const SecurityManager = new SecurityManagerSingleton();
export default SecurityManager;
