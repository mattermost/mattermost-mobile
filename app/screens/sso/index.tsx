// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useState} from 'react';
import {useIntl} from 'react-intl';
import {StyleSheet, View} from 'react-native';
import Animated from 'react-native-reanimated';
import {SafeAreaView} from 'react-native-safe-area-context';

import {nativeEntraLogin, ssoLogin, ssoLoginWithCodeExchange} from '@actions/remote/session';
import {Screens, Sso} from '@constants';
import useAndroidHardwareBackHandler from '@hooks/android_back_handler';
import {useScreenTransitionAnimation} from '@hooks/screen_transition_animation';
import {getPreauthSecret} from '@init/credentials';
import IntuneManager from '@managers/intune_manager';
import Background from '@screens/background';
import {navigateBack, navigateToScreen} from '@screens/navigation';
import EphemeralStore from '@store/ephemeral_store';
import {formatSignInRefusalError} from '@utils/auth_refusals';
import {getFullErrorMessage, isErrorWithUrl} from '@utils/errors';
import {getIntuneErrorMessage} from '@utils/intune_errors';

import SSOAuthentication from './sso_authentication';
import SSOAuthenticationWithExternalBrowser from './sso_authentication_with_external_browser';
import SSOIntune from './sso_intune';

import type {LaunchProps} from '@typings/launch';

export interface SSOProps extends LaunchProps {
    isModal?: boolean;
    config: Partial<ClientConfig>;
    license: Partial<ClientLicense>;
    ssoType: string;
    serverDisplayName: string;
    theme: Theme;
}

const AnimatedSafeArea = Animated.createAnimatedComponent(SafeAreaView);

const styles = StyleSheet.create({
    flex: {
        flex: 1,
    },
});

const SSO = ({
    isModal, config, extra,
    launchError, launchType, license, serverDisplayName,
    serverUrl, ssoType, theme,
}: SSOProps) => {
    const intl = useIntl();
    const [loginError, setLoginError] = useState<string>('');

    // Validate serverUrl is provided
    if (!serverUrl) {
        return (
            <View style={styles.flex}>
                <Background theme={theme}/>
            </View>
        );
    }

    let loginUrl = '';
    let shouldUseNativeEntra = false;

    shouldUseNativeEntra = IntuneManager.isIntuneEnabledForConfigAndLicense(config, license) &&
            config.IntuneAuthService?.toLocaleLowerCase() === ssoType.toLocaleLowerCase();

    switch (ssoType) {
        case Sso.GOOGLE: {
            loginUrl = `${serverUrl}/oauth/google/mobile_login`;
            break;
        }
        case Sso.GITLAB: {
            loginUrl = `${serverUrl}/oauth/gitlab/mobile_login`;
            break;
        }
        case Sso.SAML: {
            loginUrl = `${serverUrl}/login/sso/saml?action=mobile`;
            break;
        }
        case Sso.OFFICE365: {
            loginUrl = `${serverUrl}/oauth/office365/mobile_login`;
            break;
        }
        case Sso.OPENID: {
            loginUrl = `${serverUrl}/oauth/openid/mobile_login`;
            break;
        }
        default:
            break;
    }

    const onLoadEndError = useCallback((e: unknown, isEntraLogin = false) => {
        if (typeof e === 'string') {
            setLoginError(e);
            return;
        }

        // For Entra login errors, use intune error mapping
        if (isEntraLogin) {
            const errorMessage = getIntuneErrorMessage(e, intl);
            setLoginError(errorMessage);
            return;
        }

        const refusalMessage = formatSignInRefusalError(e, intl, config);
        if (refusalMessage) {
            setLoginError(refusalMessage);
            return;
        }

        let errorMessage = getFullErrorMessage(e);
        if (isErrorWithUrl(e) && e.url) {
            errorMessage += `\nURL: ${e.url}`;
        }
        setLoginError(errorMessage);
    }, [config, intl]);

    const goToHome = useCallback((error?: unknown) => {
        const hasError = launchError || Boolean(error);
        navigateToScreen(Screens.HOME, {extra, launchError: hasError, launchType, serverUrl}, true);
    }, [extra, launchError, launchType, serverUrl]);

    const doEntraLogin = useCallback(async () => {
        const result = await nativeEntraLogin(
            serverUrl,
            serverDisplayName,
            config.DiagnosticId!,
            config.IntuneScope!,
        );

        if (result?.error && result.failed) {
            onLoadEndError(result.error, true);
            return false;
        }
        goToHome();
        return true;
    }, [serverUrl, serverDisplayName, config.DiagnosticId, config.IntuneScope, goToHome, onLoadEndError]);

    const doSSOLogin = useCallback(async (bearerToken: string, csrfToken: string) => {
        // Add-server keeps the candidate in EphemeralStore until a session exists; re-login
        // resolves from the keychain so the secret is never serialized into Expo Router params.
        const preauthSecret = EphemeralStore.getPendingPreauthSecret(serverUrl) ?? await getPreauthSecret(serverUrl);
        const result: LoginActionResponse = await ssoLogin(serverUrl, serverDisplayName, config.DiagnosticId!, bearerToken, csrfToken, preauthSecret);
        if (result?.error && result.failed) {
            onLoadEndError(result.error);
            return;
        }
        EphemeralStore.clearPendingPreauthSecret(serverUrl);
        goToHome(result.error);
    }, [config.DiagnosticId, goToHome, onLoadEndError, serverDisplayName, serverUrl]);

    const doSSOCodeExchange = useCallback(async (loginCode: string, samlChallenge: {codeVerifier: string; state: string}) => {
        const preauthSecret = EphemeralStore.getPendingPreauthSecret(serverUrl) ?? await getPreauthSecret(serverUrl);
        const result: LoginActionResponse = await ssoLoginWithCodeExchange(serverUrl, serverDisplayName, config.DiagnosticId!, loginCode, samlChallenge, preauthSecret);
        if (result?.error && result.failed) {
            onLoadEndError(result.error);
            return;
        }
        EphemeralStore.clearPendingPreauthSecret(serverUrl);
        goToHome(result.error);
    }, [config.DiagnosticId, goToHome, onLoadEndError, serverDisplayName, serverUrl]);

    const animatedStyles = useScreenTransitionAnimation(!isModal);

    const onBackPressed = useCallback(() => {
        if (isModal) {
            navigateBack();
            return;
        }

        navigateBack();
    }, [isModal]);
    useAndroidHardwareBackHandler(Screens.SSO, onBackPressed);

    const props = {
        doSSOLogin,
        doSSOCodeExchange,
        loginError,
        loginUrl,
        serverUrl,
        setLoginError,
        theme,
    };

    let authentication;

    // Don't show web SSO if native Entra login is in progress or should be used
    if (shouldUseNativeEntra) {
        authentication = (
            <SSOIntune
                doEntraLogin={doEntraLogin}
                loginError={loginError}
                setLoginError={setLoginError}
                theme={theme}
            />
        );
    } else if (config.MobileExternalBrowser === 'true') {
        authentication = (
            <SSOAuthenticationWithExternalBrowser
                {...props}
            />
        );
    } else {
        authentication = (
            <SSOAuthentication
                {...props}
            />
        );
    }

    return (
        <View style={styles.flex}>
            <Background theme={theme}/>
            <AnimatedSafeArea style={[styles.flex, animatedStyles]}>
                {authentication}
            </AnimatedSafeArea>
        </View>
    );
};

export default SSO;
