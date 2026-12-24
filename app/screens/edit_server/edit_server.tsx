// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useState} from 'react';
import {useIntl} from 'react-intl';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {SafeAreaView} from 'react-native-safe-area-context';

import {doPing} from '@actions/remote/general';
import {Screens} from '@constants';
import DatabaseManager from '@database/manager';
import useAndroidHardwareBackHandler from '@hooks/android_back_handler';
import {getServerCredentials, removePreauthSecret, setPreauthSecret as storePreauthSecret} from '@init/credentials';
import NetworkManager from '@managers/network_manager';
import WebsocketManager from '@managers/websocket_manager';
import {getServerByDisplayName} from '@queries/app/servers';
import Background from '@screens/background';
import {navigateBack} from '@screens/navigation';
import {getErrorMessage, getFullErrorMessage, preauthSecretInvalidMessage} from '@utils/errors';
import {logWarning} from '@utils/log';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {getServerUrlAfterRedirect} from '@utils/url';

import Form from './form';
import Header from './header';
import {clientSecretAfterPreauthRollback, restorePreviousPreauthSecret} from './restore_preauth_secret';

import type ServersModel from '@typings/database/models/app/servers';

type ServerProps = {
    server: ServersModel;
    theme: Theme;
}

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    appInfo: {
        color: changeOpacity(theme.centerChannelColor, 0.56),
    },
    flex: {
        flex: 1,
    },
    scrollContainer: {
        alignItems: 'center',
        height: '100%',
        justifyContent: 'center',
    },
}));

const EditServer = ({server, theme}: ServerProps) => {
    const intl = useIntl();
    const {formatMessage} = intl;
    const [saving, setSaving] = useState(false);
    const [displayName, setDisplayName] = useState<string>(server.displayName);
    const [buttonDisabled, setButtonDisabled] = useState(Boolean(!server.displayName));
    const [displayNameError, setDisplayNameError] = useState<string | undefined>();
    const [preauthSecret, setPreauthSecret] = useState<string>('');
    const [initialPreauthSecret, setInitialPreauthSecret] = useState<string>('');
    const [preauthSecretError, setPreauthSecretError] = useState<string | undefined>();
    const [showAdvancedOptions, setShowAdvancedOptions] = useState<boolean>(false);
    const [validating, setValidating] = useState(false);
    const styles = getStyleSheet(theme);

    const close = useCallback(() => {
        navigateBack();
    }, []);

    // Load current preauth secret from credentials
    useEffect(() => {
        const loadCredentials = async () => {
            try {
                const credentials = await getServerCredentials(server.url);
                const currentPreauthSecret = credentials?.preauthSecret || '';
                setPreauthSecret(currentPreauthSecret);
                setInitialPreauthSecret(currentPreauthSecret);

                // Auto-open advanced options if preauth secret exists
                if (currentPreauthSecret) {
                    setShowAdvancedOptions(true);
                }
            } catch (error) {
                // Credentials not found or error loading, keep empty
            }
        };

        loadCredentials();
    }, [server.url]);

    useEffect(() => {
        setButtonDisabled(Boolean(!displayName));
    }, [displayName]);

    // Candidate secret must be applied to the live client before ping: the cached session would
    // otherwise keep answering with the previous secret. Concurrent traffic may briefly use the
    // candidate; handleUpdate rolls it back when validation fails.
    const applyPreauthSecretHeader = useCallback(async (secret: string) => {
        let client;
        try {
            client = NetworkManager.getClient(server.url);
        } catch {
            // No client cached for this server yet; nothing to update.
            return;
        }
        await client.setPreauthSecretHeader(secret);
    }, [server.url]);

    const showPreauthSaveError = useCallback(() => {
        setPreauthSecretError(formatMessage({
            id: 'mobile.server.preauth_secret.save_failed',
            defaultMessage: 'Unable to save authentication secret. Please try again.',
        }));
        setShowAdvancedOptions(true);
        setSaving(false);
    }, [formatMessage]);

    const validateServer = useCallback(async (): Promise<boolean> => {
        setValidating(true);

        try {
            const trimmedSecret = preauthSecret.trim();
            const secretForValidation = trimmedSecret || undefined;

            // Only fall back to HTTP when the saved URL isn't explicitly HTTPS; the secret is only sent over HTTPS
            let headRequest = await getServerUrlAfterRedirect(server.url, false, secretForValidation);
            if (!headRequest.url && !server.url.toLowerCase().startsWith('https:')) {
                headRequest = await getServerUrlAfterRedirect(server.url.replace('https:', 'http:'), true, secretForValidation);
            }
            if (!headRequest.url) {
                setPreauthSecretError(getErrorMessage(headRequest.error, intl));
                setShowAdvancedOptions(true);
                return false;
            }

            // Passing the live client also stops doPing invalidating a session that is still in use.
            await applyPreauthSecretHeader(trimmedSecret);
            let pingClient;
            try {
                pingClient = NetworkManager.getClient(server.url);
            } catch {
                pingClient = undefined;
            }

            const result = await doPing(
                headRequest.url, // serverUrl
                true, // verifyPushProxy
                undefined, // timeoutInterval
                secretForValidation, // preauthSecret
                pingClient, // client
            );
            if (result.error) {
                if (result.isPreauthError) {
                    setPreauthSecretError(formatMessage(preauthSecretInvalidMessage));
                    setShowAdvancedOptions(true);
                } else {
                    setPreauthSecretError(getErrorMessage(result.error, intl));
                    setShowAdvancedOptions(true);
                }
                return false;
            }

            return true;
        } catch (error) {
            // Handle any unexpected errors during validation
            setPreauthSecretError(formatMessage({
                id: 'mobile.server.validation.error',
                defaultMessage: 'Unable to validate server. Please check your connection and try again.',
            }));
            setShowAdvancedOptions(true);
            return false;
        } finally {
            setValidating(false);
        }
    }, [server.url, preauthSecret, applyPreauthSecretHeader, formatMessage, intl]);

    const handleUpdate = useCallback(async () => {
        if (buttonDisabled) {
            return;
        }

        if (displayNameError) {
            setDisplayNameError(undefined);
        }

        if (preauthSecretError) {
            setPreauthSecretError(undefined);
        }

        setSaving(true);

        // Check display name uniqueness
        const knownServer = await getServerByDisplayName(displayName);
        if (knownServer && knownServer.lastActiveAt > 0 && knownServer.url !== server.url) {
            setButtonDisabled(true);
            setDisplayNameError(formatMessage({
                id: 'mobile.server_name.exists',
                defaultMessage: 'You are using this name for another server.',
            }));
            setSaving(false);
            return;
        }

        // Only validate server connection if preauth secret has changed
        const preauthSecretChanged = preauthSecret.trim() !== initialPreauthSecret.trim();
        if (preauthSecretChanged) {
            const isValidServer = await validateServer();
            if (!isValidServer) {
                // Validation put the candidate secret on the live client, so put the stored one back.
                try {
                    await applyPreauthSecretHeader(initialPreauthSecret.trim());
                } catch (error) {
                    logWarning('EditServer.handleUpdate: could not restore preauth header', getFullErrorMessage(error));
                }
                setSaving(false);
                return;
            }
        }

        // Save display name
        await DatabaseManager.updateServerDisplayName(server.url, displayName);

        if (preauthSecretChanged) {
            const trimmedSecret = preauthSecret.trim();
            if (trimmedSecret) {
                const stored = await storePreauthSecret(server.url, trimmedSecret);
                if (!stored) {
                    try {
                        await applyPreauthSecretHeader(initialPreauthSecret.trim());
                    } catch (error) {
                        logWarning('EditServer.handleUpdate: could not restore preauth header', getFullErrorMessage(error));
                    }
                    showPreauthSaveError();
                    return;
                }
            } else {
                const removed = await removePreauthSecret(server.url);
                if (!removed) {
                    try {
                        await applyPreauthSecretHeader(initialPreauthSecret.trim());
                    } catch (error) {
                        logWarning('EditServer.handleUpdate: could not restore preauth header', getFullErrorMessage(error));
                    }
                    showPreauthSaveError();
                    return;
                }
            }

            const credentials = await getServerCredentials(server.url);

            // Re-apply if a client exists; otherwise create one with the new secret.
            let hasClient = true;
            try {
                NetworkManager.getClient(server.url);
            } catch {
                hasClient = false;
            }

            // Keychain already has the new value; put the previous one back so a later save that
            // thinks nothing changed cannot leave the wrong secret stored.
            const failClientSync = async (context: string) => {
                const rolledBack = await restorePreviousPreauthSecret(server.url, initialPreauthSecret);
                if (!rolledBack) {
                    logWarning(`EditServer.handleUpdate: could not roll back preauth secret after ${context}`);
                }
                const credentialsAfterRollback = rolledBack ? undefined : await getServerCredentials(server.url);
                const secretForClient = clientSecretAfterPreauthRollback(
                    rolledBack,
                    initialPreauthSecret,
                    credentialsAfterRollback?.preauthSecret,
                    trimmedSecret,
                );
                try {
                    await applyPreauthSecretHeader(secretForClient.trim());
                } catch (restoreError) {
                    logWarning('EditServer.handleUpdate: could not restore preauth header', getFullErrorMessage(restoreError));
                }
                setPreauthSecretError(formatMessage({
                    id: 'mobile.server.validation.error',
                    defaultMessage: 'Unable to validate server. Please check your connection and try again.',
                }));
                setShowAdvancedOptions(true);
                setSaving(false);
            };

            if (hasClient) {
                try {
                    await applyPreauthSecretHeader(trimmedSecret);
                } catch (error) {
                    logWarning('EditServer.handleUpdate: could not update preauth header', getFullErrorMessage(error));
                    await failClientSync('header failure');
                    return;
                }
            } else {
                try {
                    await NetworkManager.createClient(server.url, credentials?.token, trimmedSecret || undefined);
                } catch (error) {
                    logWarning('EditServer.handleUpdate: could not create client', getFullErrorMessage(error));
                    await failClientSync('createClient failure');
                    return;
                }
            }

            try {
                // WebsocketManager.initializeClient reuses the existing client and never re-reads
                // the keychain, so the client has to be rebuilt for the new secret to be used.
                if (credentials?.token) {
                    await WebsocketManager.createClient(server.url, credentials.token, trimmedSecret || undefined);
                    await WebsocketManager.initializeClient(server.url);
                }
            } catch (error) {
                logWarning('EditServer.handleUpdate: could not rebuild the WebSocket client', getFullErrorMessage(error));
            }
        }

        navigateBack();
    }, [buttonDisabled, displayName, displayNameError, preauthSecretError, server.url, preauthSecret, initialPreauthSecret, applyPreauthSecretHeader, formatMessage, showPreauthSaveError, validateServer]);

    const handleDisplayNameTextChanged = useCallback((text: string) => {
        setDisplayName(text);
        setDisplayNameError(undefined);
    }, []);

    const handlePreauthSecretTextChanged = useCallback((text: string) => {
        setPreauthSecret(text);
        setPreauthSecretError(undefined);
    }, []);

    useAndroidHardwareBackHandler(Screens.EDIT_SERVER, close);

    return (
        <View style={styles.flex}>
            <Background theme={theme}/>
            <SafeAreaView
                key={'server_content'}
                style={styles.flex}
                testID='edit_server.screen'
            >
                <KeyboardAwareScrollView
                    bounces={false}
                    contentContainerStyle={styles.scrollContainer}
                    keyboardDismissMode='on-drag'
                    keyboardShouldPersistTaps='handled'
                    scrollToOverflowEnabled={true}
                    style={styles.flex}
                    mode='layout'
                >
                    <Header theme={theme}/>
                    <Form
                        buttonDisabled={buttonDisabled}
                        connecting={saving || validating}
                        displayName={displayName}
                        displayNameError={displayNameError}
                        handleUpdate={handleUpdate}
                        handleDisplayNameTextChanged={handleDisplayNameTextChanged}
                        handlePreauthSecretTextChanged={handlePreauthSecretTextChanged}
                        preauthSecret={preauthSecret}
                        preauthSecretError={preauthSecretError}
                        serverUrl={server.url}
                        setShowAdvancedOptions={setShowAdvancedOptions}
                        showAdvancedOptions={showAdvancedOptions}
                        theme={theme}
                    />
                </KeyboardAwareScrollView>
            </SafeAreaView>
        </View>
    );
};

export default EditServer;
