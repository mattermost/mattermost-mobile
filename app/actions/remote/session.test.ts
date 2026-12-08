// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createIntl} from 'react-intl';
import {Alert, DeviceEventEmitter, Platform} from 'react-native';

import {cancelSessionNotification, findSession} from '@actions/local/session';
import {doPing} from '@actions/remote/general';
import {Events} from '@constants';
import {GLOBAL_IDENTIFIERS, SYSTEM_IDENTIFIERS} from '@constants/database';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import WebsocketManager from '@managers/websocket_manager';
import EphemeralStore from '@store/ephemeral_store';
import TestHelper from '@test/test_helper';
import {IntuneAccessDeniedError} from '@utils/intune_errors';
import {logWarning} from '@utils/log';
import {getServerUrlAfterRedirect} from '@utils/url';

import {
    addPushProxyVerificationStateFromLogin,
    forceLogoutIfNecessary,
    fetchSessions,
    login,
    logout,
    getMobileQrLoginPreview,
    mobileQrLogin,
    nativeEntraLogin,
    scheduleSessionNotification,
    sendPasswordResetEmail,
    ssoLogin,
} from './session';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {LoginArgs} from '@typings/database/database';
import type SystemModel from '@typings/database/models/servers/system';

const intl = createIntl({
    locale: 'en',
    messages: {},
});

const serverUrl = 'baseHandler.test.com';
let operator: ServerDataOperator;

const user1 = TestHelper.fakeUser({id: 'userid1', username: 'user1', email: 'user1@mattermost.com', roles: ''});

const session1 = {id: 'sessionid1', user_id: user1.id, device_id: 'deviceid', props: {csrf: 'csrfid'}} as Session;

const throwFunc = () => {
    throw Error('error');
};

const mockClient = {
    login: jest.fn(() => user1),
    loginByIntune: jest.fn().mockResolvedValue(user1),
    loginByMobileQrToken: jest.fn(),
    getMobileQrLoginPreview: jest.fn(),
    setCSRFToken: jest.fn(),
    setClientCredentials: jest.fn(),
    getClientConfigOld: jest.fn(() => ({})),
    getClientLicenseOld: jest.fn(() => ({})),
    getSessions: jest.fn(() => [session1]),
    sendPasswordResetEmail: jest.fn(() => ({status: 200})),
    getMe: jest.fn(() => user1),
    logout: jest.fn(),
};

const mockWebsocketClient = {
    close: jest.fn(),
};

let mockGetPushProxyVerificationState: jest.Mock;
jest.mock('@store/ephemeral_store', () => {
    const original = jest.requireActual('@store/ephemeral_store');
    mockGetPushProxyVerificationState = jest.fn(() => 'verified');
    return {
        ...original,
        getPushProxyVerificationState: mockGetPushProxyVerificationState,
        clearPendingPreauthSecret: jest.fn(),
        getPendingPreauthSecret: jest.fn(),
        setSilentLogout: jest.fn(),
        clearSilentLogout: jest.fn(),
    };
});

jest.mock('@queries/app/global', () => {
    const original = jest.requireActual('@queries/app/global');
    return {
        ...original,
        getDeviceToken: jest.fn().mockResolvedValue('apple_rn-v2:standard-token'),
        getVoIPDeviceToken: jest.fn().mockResolvedValue('apple_rn-v2:voip-token'),
    };
});

let mockFetch: jest.Mock;
jest.mock('@react-native-community/netinfo', () => {
    const original = jest.requireActual('@react-native-community/netinfo');
    mockFetch = jest.fn(() => ({isInternetReachable: true}));
    return {
        ...original,
        fetch: mockFetch,
    };
});

let mockCancelLocalNotification: jest.Mock;
jest.mock('react-native-notifications', () => {
    const original = jest.requireActual('react-native-notifications');
    mockCancelLocalNotification = jest.fn();
    return {
        ...original,
        Notifications: {
            ...original.Notifications,
            cancelLocalNotification: mockCancelLocalNotification,
        },
    };
});

let mockGetCSRFFromCookie: jest.Mock;
jest.mock('@utils/security', () => {
    const original = jest.requireActual('@utils/security');
    mockGetCSRFFromCookie = jest.fn(() => 'csrfid');
    return {
        ...original,
        getCSRFFromCookie: mockGetCSRFFromCookie,
    };
});

jest.mock('@actions/remote/general', () => ({
    doPing: jest.fn(),
}));

jest.mock('@utils/url', () => ({
    ...jest.requireActual('@utils/url'),
    getServerUrlAfterRedirect: jest.fn(),
}));

jest.mock('@utils/log', () => {
    const original = jest.requireActual('@utils/log');
    return {
        ...original,
        logWarning: jest.fn(),
    };
});

describe('Session Actions', () => {
    beforeAll(() => {
    // @ts-ignore
        NetworkManager.getClient = () => mockClient;

        // @ts-ignore
        WebsocketManager.getClient = () => mockWebsocketClient;
    });

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    describe('sessions', () => {
        it('addPushProxyVerificationStateFromLogin - handle not found database', async () => {
            const result = await addPushProxyVerificationStateFromLogin('foo');
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
        });

        it('addPushProxyVerificationStateFromLogin - no verification', async () => {
            mockGetPushProxyVerificationState.mockImplementationOnce(() => '');
            const result = await addPushProxyVerificationStateFromLogin(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('addPushProxyVerificationStateFromLogin - base case', async () => {
            const result = await addPushProxyVerificationStateFromLogin(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('forceLogoutIfNecessary - handle not found database', async () => {
            const result = await forceLogoutIfNecessary('foo', {});
            expect(result).toBeDefined();
            expect(result.error).toBeTruthy();
            expect(result.logout).toBe(false);
        });

        it('forceLogoutIfNecessary - logout expected from 401', async () => {
            await operator.handleSystem({systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_USER_ID, value: user1.id}], prepareRecordsOnly: false});

            const result = await forceLogoutIfNecessary(serverUrl, {status_code: 401, url: '/api/v4/users/me'});
            expect(result).toBeDefined();
            expect(result.error).toBeNull();
            expect(result.logout).toBe(true);
        });

        it('forceLogoutIfNecessary - logout not expected', async () => {
            await operator.handleSystem({systems: [{id: SYSTEM_IDENTIFIERS.CURRENT_USER_ID, value: user1.id}], prepareRecordsOnly: false});

            const result = await forceLogoutIfNecessary(serverUrl, {status_code: 500, url: '/api/v4/users/me'});
            expect(result).toBeDefined();
            expect(result.error).toBeNull();
            expect(result.logout).toBe(false);
        });

        it('fetchSessions - handle error', async () => {
            mockClient.getSessions.mockImplementationOnce(jest.fn(throwFunc));
            const result = await fetchSessions('foo', '');
            expect(result).toBeUndefined();
        });

        it('fetchSessions - handle client error', async () => {
            jest.spyOn(NetworkManager, 'getClient').mockImplementationOnce(throwFunc);

            const result = await fetchSessions(serverUrl, user1.id);
            expect(result).toBeUndefined();
        });

        it('fetchSessions - base case', async () => {
            const result = await fetchSessions(serverUrl, user1.id);
            expect(result).toBeDefined();
            expect(result?.length).toBe(1);
        });

        it('login - base case', async () => {
            const result = await login(serverUrl, {config: {DiagnosticId: 'diagnosticid'}} as LoginArgs);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
            expect(result.failed).toBe(false);
        });

        it('login - handle throw on login request', async () => {
            mockClient.login.mockImplementationOnce(jest.fn(throwFunc));

            const result = await login(serverUrl, {config: {DiagnosticId: 'diagnosticid'}} as LoginArgs);
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
            expect(result.failed).toBe(true);
        });

        it('login - handle throw after login request', async () => {
            jest.spyOn(DatabaseManager, 'setActiveServerDatabase').mockImplementationOnce(throwFunc);

            const result = await login(serverUrl, {config: {DiagnosticId: 'diagnosticid'}} as LoginArgs);
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
            expect(result.failed).toBe(false);
        });

        it('cancelSessionNotification - handle not found database', async () => {
            const result = await cancelSessionNotification('foo');
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
        });

        it('cancelSessionNotification - base case', async () => {
            await operator.handleSystem({
                systems: [{
                    id: SYSTEM_IDENTIFIERS.SESSION_EXPIRATION,
                    value: {
                        id: 'sessionid1',
                        notificationId: 'notificationid',
                        expiresAt: 123,
                    },
                }],
                prepareRecordsOnly: false,
            });

            const result = await cancelSessionNotification(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('cancelSessionNotification - no expired session', async () => {
            const result = await cancelSessionNotification(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('scheduleSessionNotification - handle not found database', async () => {
            const result = await scheduleSessionNotification('foo');
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
        });

        it('scheduleSessionNotification - base case', async () => {
            await operator.handleSystem({
                systems: [{
                    id: SYSTEM_IDENTIFIERS.SESSION_EXPIRATION,
                    value: {
                        id: 'sessionid1',
                        notificationId: 'notificationid',
                        expiresAt: 123,
                    },
                }],
                prepareRecordsOnly: false,
            });

            const result = await scheduleSessionNotification(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('scheduleSessionNotification - no session', async () => {
            mockClient.getSessions.mockImplementationOnce(() => []);
            const result = await scheduleSessionNotification(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('scheduleSessionNotification - null sessions', async () => {
            mockClient.getSessions.mockImplementationOnce(() => null as any);
            const result = await scheduleSessionNotification(serverUrl);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
        });

        it('sendPasswordResetEmail - handle error', async () => {
            mockClient.sendPasswordResetEmail.mockImplementationOnce(jest.fn(throwFunc));
            const result = await sendPasswordResetEmail('foo', '');
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
        });

        it('sendPasswordResetEmail - base case', async () => {
            const result = await sendPasswordResetEmail(serverUrl, user1.email);
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
            expect(result.status).toBe(200);
        });

        it('ssoLogin - handle error', async () => {
            mockClient.getMe.mockImplementationOnce(jest.fn(throwFunc));
            const result = await ssoLogin('foo', '', '', '', '');
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
            expect(result.failed).toBe(true);
        });

        it('ssoLogin - base case', async () => {
            const result = await ssoLogin(serverUrl, 'servername', 'diagnosticid', 'authtoken', 'csrftoken');
            expect(result).toBeDefined();
            expect(result.error).toBeUndefined();
            expect(result.failed).toBe(false);
        });

        it('ssoLogin - handle throw after login request', async () => {
            jest.spyOn(DatabaseManager, 'setActiveServerDatabase').mockImplementationOnce(throwFunc);

            const result = await ssoLogin(serverUrl, 'servername', 'diagnosticid', 'authtoken', 'csrftoken');
            expect(result).toBeDefined();
            expect(result.error).toBeDefined();
            expect(result.failed).toBe(false);
        });

        it('findSession - handle not found database', async () => {
            const result = await findSession('foo', []);
            expect(result).toBeUndefined();
        });

        it('findSession - by id', async () => {
            await operator.handleSystem({
                systems: [{
                    id: SYSTEM_IDENTIFIERS.SESSION_EXPIRATION,
                    value: {
                        id: 'sessionid1',
                        notificationId: 'notificationid',
                        expiresAt: 123,
                    },
                }],
                prepareRecordsOnly: false,
            });

            const session = await findSession(serverUrl, [session1]);
            expect(session).toBeDefined();
        });

        it('findSession - by device', async () => {
            await DatabaseManager.appDatabase?.operator.handleGlobal({
                globals: [{id: GLOBAL_IDENTIFIERS.DEVICE_TOKEN, value: 'deviceid'}],
                prepareRecordsOnly: false,
            });

            const session = await findSession(serverUrl, [session1]);
            expect(session).toBeDefined();
        });

        it('findSession - non-match device token', async () => {
            await DatabaseManager.appDatabase?.operator.handleGlobal({
                globals: [{id: GLOBAL_IDENTIFIERS.DEVICE_TOKEN, value: 'diffdeviceid'}],
                prepareRecordsOnly: false,
            });

            const session = await findSession(serverUrl, [session1]);
            expect(session).toBeDefined();
        });

        it('findSession - by csrf', async () => {
            const session = await findSession(serverUrl, [session1]);
            expect(session).toBeDefined();
        });

        it('findSession - no csrf token', async () => {
            mockGetCSRFFromCookie.mockResolvedValueOnce('');
            const session = await findSession(serverUrl, [session1]);
            expect(session).toBeUndefined();
        });

        it('findSession - by os', async () => {
            const session = await findSession(serverUrl, [{...session1, props: {os: Platform.OS, csrf: 'diffcsrfid'}}]);
            expect(session).toBeDefined();
        });

        it('findSession - handle error', async () => {
            jest.spyOn(DatabaseManager, 'getServerDatabaseAndOperator').mockImplementationOnce(throwFunc);
            const result = await findSession(serverUrl, []);
            expect(result).toBeUndefined();
        });
    });

    describe('logout', () => {
        const mockEmit = jest.spyOn(DeviceEventEmitter, 'emit').mockImplementation(() => true);
        const mockAlert = jest.spyOn(Alert, 'alert').mockImplementation(() => true);

    type TestCase = {
        options: {
            skipServerLogout: boolean;
            logoutOnAlert: boolean;
            removeServer: boolean;
            skipEvents: boolean;
        };
        withIntl: boolean;
        clientReturnError: boolean;
    }

    const testCases: TestCase[] = [];
    for (const skipServerLogout of [false, true]) {
        for (const logoutOnAlert of [false, true]) {
            for (const removeServer of [false, true]) {
                for (const skipEvents of [false, true]) {
                    for (const withIntl of [false, true]) {
                        for (const clientReturnError of [false, true]) {
                            testCases.push({options: {
                                skipServerLogout,
                                logoutOnAlert,
                                removeServer,
                                skipEvents},
                            withIntl,
                            clientReturnError});
                        }
                    }
                }
            }
        }
    }

    test.each(testCases)('%j', async ({clientReturnError, options, withIntl}) => {
        if (clientReturnError) {
            mockClient.logout.mockImplementationOnce(() => {
                throw new Error('logout error');
            });
        } else {
            mockClient.logout = jest.fn(() => ({status: 'OK'}));
        }

        const mockFormatMessage = jest.spyOn(intl, 'formatMessage');

        const shouldCallClient = !options.skipServerLogout;
        const shouldLogWarning = shouldCallClient && clientReturnError;
        const shouldShowAlert = shouldCallClient && clientReturnError;
        const shouldEmit = !options.skipEvents;
        const shouldEmitBeforeAlert = shouldEmit && (!shouldShowAlert || options.logoutOnAlert);
        const shouldEmitAfterAlert = shouldEmit && !shouldEmitBeforeAlert;
        const expectedResult = !(shouldShowAlert && !options.logoutOnAlert);
        const shouldCloseWebsocket = options.skipServerLogout || !clientReturnError || options.logoutOnAlert;

        const clientCalls = shouldCallClient ? 1 : 0;
        const alertButtons = options.logoutOnAlert ? 1 : 2;

        const result = await logout(serverUrl, withIntl ? intl : undefined, {...options});

        expect(result.data).toBe(expectedResult);
        expect(mockClient.logout).toHaveBeenCalledTimes(clientCalls);
        if (shouldLogWarning) {
            expect(logWarning).toHaveBeenCalled();
        }

        if (shouldEmitBeforeAlert) {
            expect(mockEmit).toHaveBeenCalledWith(Events.SERVER_LOGOUT, {serverUrl, removeServer: options.removeServer});
        } else {
            expect(mockEmit).not.toHaveBeenCalled();
        }

        if (shouldCloseWebsocket) {
            expect(mockWebsocketClient.close).toHaveBeenCalledWith(true);
        } else {
            expect(mockWebsocketClient.close).not.toHaveBeenCalled();
        }

        if (shouldShowAlert) {
            if (withIntl) {
                expect(mockFormatMessage).toHaveBeenCalled();
            }
            expect(mockAlert).toHaveBeenCalled();
            expect(mockAlert.mock.calls[0][2]).toHaveLength(alertButtons);
            if (alertButtons === 2) {
                mockAlert.mock.calls[0][2]?.[0].onPress?.();
                expect(mockClient.logout).toHaveBeenCalledTimes(clientCalls);
                expect(mockEmit).toHaveBeenCalledTimes(0);
            }

            mockAlert.mock.calls[0][2]?.[alertButtons - 1].onPress?.(); // Last button should be confirm
            expect(mockClient.logout).toHaveBeenCalledTimes(clientCalls);
            if (shouldEmitAfterAlert) {
                expect(mockEmit).toHaveBeenCalledWith(Events.SERVER_LOGOUT, {serverUrl, removeServer: options.removeServer});
            } else {
                expect(mockEmit).toHaveBeenCalledTimes(shouldEmitBeforeAlert ? 1 : 0);
            }
        } else {
            expect(mockFormatMessage).not.toHaveBeenCalled();
            expect(mockAlert).not.toHaveBeenCalled();
        }
    });
    });

    describe('mobileQrLogin', () => {
        const qrServerUrl = 'qr.example.com';
        const resolvedServerUrl = 'https://qr.example.com';
        const qrToken = 'a'.repeat(64);

        beforeEach(async () => {
            jest.clearAllMocks();
            jest.mocked(getServerUrlAfterRedirect).mockResolvedValue({url: resolvedServerUrl});
            jest.mocked(doPing).mockResolvedValue({});
            jest.spyOn(NetworkManager, 'createClient').mockResolvedValue(mockClient as never);
            mockClient.getClientConfigOld.mockReturnValue({SiteName: 'QR Server', DiagnosticId: 'qr-diagnostic-id'});
            mockClient.loginByMobileQrToken.mockReset().mockResolvedValue({token: 'session-token', csrf: 'csrf-token'});
            mockClient.getMe.mockReturnValue(user1);
        });

        afterEach(async () => {
            await DatabaseManager.destroyServerDatabase(resolvedServerUrl);
        });

        it('should redeem the code, set the credentials and complete the login', async () => {
            const result = await mobileQrLogin(qrServerUrl, qrToken);

            expect(result.failed).toBe(false);
            expect(result.error).toBeUndefined();
            expect(NetworkManager.createClient).toHaveBeenCalledWith(resolvedServerUrl, undefined);
            expect(mockClient.loginByMobileQrToken).toHaveBeenCalledWith(qrToken, 'apple_rn-v2:standard-token', 'apple_rn-v2:voip-token');
            expect(mockClient.setClientCredentials).toHaveBeenCalledWith('session-token', undefined);
            expect(mockClient.setCSRFToken).toHaveBeenCalledWith('csrf-token');

            const serverDatabase = DatabaseManager.serverDatabases[resolvedServerUrl];
            expect(serverDatabase).toBeDefined();
            const currentUserId = await serverDatabase!.database.get<SystemModel>('System').find(SYSTEM_IDENTIFIERS.CURRENT_USER_ID);
            expect(currentUserId.value).toBe(user1.id);
        });

        it('should retry with http when https cannot be resolved', async () => {
            jest.mocked(getServerUrlAfterRedirect).
                mockResolvedValueOnce({error: new Error('no https')}).
                mockResolvedValueOnce({url: 'http://qr.example.com'});

            const result = await mobileQrLogin(qrServerUrl, qrToken);

            expect(getServerUrlAfterRedirect).toHaveBeenNthCalledWith(2, qrServerUrl, true);
            expect(NetworkManager.createClient).toHaveBeenCalledWith('http://qr.example.com', undefined);
            expect(result.failed).toBe(false);
            await DatabaseManager.destroyServerDatabase('http://qr.example.com');
        });

        it('should return the error when the server cannot be reached', async () => {
            const error = new Error('unreachable');
            jest.mocked(getServerUrlAfterRedirect).mockResolvedValue({error});

            const result = await mobileQrLogin(qrServerUrl, qrToken);

            expect(result).toEqual({error, failed: true});
            expect(mockClient.loginByMobileQrToken).not.toHaveBeenCalled();
        });

        it('should return the client error so the status code can be inspected', async () => {
            const error = {status_code: 401, server_error_id: 'api.user.mobile_qr_login.invalid_token.app_error'};
            mockClient.loginByMobileQrToken.mockRejectedValueOnce(error);

            const result = await mobileQrLogin(qrServerUrl, qrToken);

            expect(result).toEqual({error, failed: true});
            expect(mockClient.setClientCredentials).not.toHaveBeenCalled();
            expect(mockClient.setCSRFToken).not.toHaveBeenCalled();
            expect(DatabaseManager.serverDatabases[resolvedServerUrl]).toBeUndefined();
        });
    });

    describe('getMobileQrLoginPreview', () => {
        const qrServerUrl = 'qr.example.com';
        const resolvedServerUrl = 'https://qr.example.com';
        const qrToken = 'a'.repeat(64);
        const preview = {username: 'alice', display_name: 'Alice Smith', site_name: 'Mattermost'};

        beforeEach(() => {
            jest.clearAllMocks();
            jest.mocked(getServerUrlAfterRedirect).mockResolvedValue({url: resolvedServerUrl});
            jest.spyOn(NetworkManager, 'createClient').mockResolvedValue(mockClient as never);
            mockClient.getMobileQrLoginPreview.mockReset().mockResolvedValue(preview);
        });

        it('should fetch the preview from the resolved server without signing in', async () => {
            const result = await getMobileQrLoginPreview(qrServerUrl, qrToken);

            expect(result).toEqual({preview, serverUrl: resolvedServerUrl});
            expect(NetworkManager.createClient).toHaveBeenCalledWith(resolvedServerUrl, undefined);
            expect(mockClient.getMobileQrLoginPreview).toHaveBeenCalledWith(qrToken);
            expect(mockClient.loginByMobileQrToken).not.toHaveBeenCalled();
        });

        it('should not replace the client of a loaded server', async () => {
            jest.spyOn(DatabaseManager, 'searchUrl').mockReturnValueOnce(resolvedServerUrl);

            const result = await getMobileQrLoginPreview(qrServerUrl, qrToken);

            expect(result).toEqual({alreadySignedIn: resolvedServerUrl});
            expect(NetworkManager.createClient).not.toHaveBeenCalled();
            expect(mockClient.getMobileQrLoginPreview).not.toHaveBeenCalled();
        });

        it('should return the error when the server cannot be reached', async () => {
            const error = new Error('unreachable');
            jest.mocked(getServerUrlAfterRedirect).mockResolvedValue({error});

            const result = await getMobileQrLoginPreview(qrServerUrl, qrToken);

            expect(result).toEqual({error});
            expect(mockClient.getMobileQrLoginPreview).not.toHaveBeenCalled();
        });

        it('should return the client error so the status code can be inspected', async () => {
            const error = {status_code: 401, server_error_id: 'api.user.mobile_qr_login.invalid_token.app_error'};
            mockClient.getMobileQrLoginPreview.mockRejectedValueOnce(error);

            const result = await getMobileQrLoginPreview(qrServerUrl, qrToken);

            expect(result).toEqual({error});
        });
    });

    describe('nativeEntraLogin', () => {
        const serverDisplayName = 'Test Server';
        const serverIdentifier = 'test-server-id';
        const intuneScope = 'api://test-scope/.default';

        const mockTokens = {
            accessToken: 'mock-access-token',
            idToken: 'mock-id-token',
            identity: {
                upn: 'test@example.com',
                tid: 'tenant-id',
                oid: 'object-id',
            },
        };

        let IntuneManager: any;

        beforeEach(() => {
        // Get the mocked IntuneManager
            IntuneManager = require('@managers/intune_manager').default;

            // Reset all mocks
            jest.clearAllMocks();

            // Set up default implementations
            IntuneManager.login.mockResolvedValue(mockTokens);
            IntuneManager.enrollServer.mockReturnValue(undefined);
            IntuneManager.enrollAndWait.mockResolvedValue('enrolled');
            IntuneManager.isManagedServer.mockReturnValue(false);

            mockClient.loginByIntune.mockReset().mockImplementation(() => Promise.resolve(user1));
            mockGetCSRFFromCookie.mockImplementation(() => Promise.resolve('csrfid'));
        });

        it('should successfully login on first try without enrollment', async () => {
            IntuneManager.isManagedServer.mockReturnValue(false);
            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(false);
            expect(IntuneManager.login).toHaveBeenCalledWith(serverUrl, [intuneScope]);
            expect(mockClient.loginByIntune).toHaveBeenCalledWith(
                mockTokens.accessToken,
                'apple_rn-v2:standard-token',
                'apple_rn-v2:voip-token',
            );
            expect(mockClient.setCSRFToken).toHaveBeenCalledWith('csrfid');
            expect(IntuneManager.enrollAndWait).toHaveBeenCalledWith(serverUrl, mockTokens.identity);
        });

        it('should handle 401 token expiration and retry with refreshed token', async () => {
            const refreshedTokens = {
                ...mockTokens,
                accessToken: 'refreshed-access-token',
            };

            mockClient.loginByIntune.mockRejectedValueOnce({status_code: 401} as never).mockResolvedValueOnce(user1);
            IntuneManager.login.mockResolvedValueOnce(mockTokens).mockResolvedValueOnce(refreshedTokens);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(false);
            expect(IntuneManager.login).toHaveBeenCalledTimes(2);
            expect(mockClient.loginByIntune).toHaveBeenCalledTimes(2);
            expect(mockClient.loginByIntune).toHaveBeenNthCalledWith(
                2,
                refreshedTokens.accessToken,
                'apple_rn-v2:standard-token',
                'apple_rn-v2:voip-token',
            );
        });

        it('should enroll with the identity of the refreshed tokens after a 401 retry', async () => {
            const refreshedTokens = {
                ...mockTokens,
                accessToken: 'refreshed-access-token',
                identity: {upn: 'other@example.com', tid: 'tenant-id', oid: 'other-object-id'},
            };

            mockClient.loginByIntune.mockRejectedValueOnce({status_code: 401} as never).mockResolvedValueOnce(user1);
            IntuneManager.login.mockResolvedValueOnce(mockTokens).mockResolvedValueOnce(refreshedTokens);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(false);
            expect(IntuneManager.enrollAndWait).toHaveBeenCalledTimes(1);
            expect(IntuneManager.enrollAndWait).toHaveBeenCalledWith(serverUrl, refreshedTokens.identity);
        });

        it('should handle 412 MAM enrollment required', async () => {
            const error = {status_code: 412};
            mockClient.loginByIntune.mockRejectedValueOnce(error);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toEqual(error);
        });

        it('should handle 400 LDAP user missing error', async () => {
            const error = {
                status_code: 400,
                server_error_id: 'ent.intune.login.ldap_user_missing.app_error',
            };
            mockClient.loginByIntune.mockRejectedValueOnce(error);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toEqual(error);
        });

        it('should handle 409 user deactivated error', async () => {
            const error = {status_code: 409};
            mockClient.loginByIntune.mockRejectedValueOnce(error);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toEqual(error);
        });

        it('should handle 428 account creation blocked error', async () => {
            const error = {
                status_code: 428,
                server_error_id: 'ent.intune.login.account_creation_blocked.app_error',
            };
            mockClient.loginByIntune.mockRejectedValueOnce(error);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toEqual(error);
        });

        it('should handle MSAL login failure', async () => {
            const msalError = {
                domain: 'MSALErrorDomain',
                code: -50005,
                message: 'User canceled authentication',
            };
            IntuneManager.login.mockRejectedValueOnce(msalError);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toEqual(msalError);
        });

        it('should enroll in MAM after successful login if not already managed', async () => {
            IntuneManager.isManagedServer.mockReturnValue(false);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(false);
            expect(IntuneManager.isManagedServer).toHaveBeenCalledWith(serverUrl);
            expect(IntuneManager.enrollAndWait).toHaveBeenCalledWith(serverUrl, mockTokens.identity);
        });

        it('should skip MAM enrollment if already managed', async () => {
            IntuneManager.isManagedServer.mockReturnValue(true);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(false);
            expect(IntuneManager.isManagedServer).toHaveBeenCalledWith(serverUrl);
            expect(IntuneManager.enrollAndWait).not.toHaveBeenCalled();
        });

        it.each(['not_protected', 'not_licensed'])('should end the session and fail with an access denied error when enrollment ends as %s', async (outcome) => {
            IntuneManager.enrollAndWait.mockResolvedValue(outcome);
            const mockEmit = jest.spyOn(DeviceEventEmitter, 'emit').mockImplementation(() => true);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toBeInstanceOf(IntuneAccessDeniedError);
            expect((result.error as IntuneAccessDeniedError).reason).toBe(outcome);
            expect(mockEmit).toHaveBeenCalledWith(Events.SERVER_LOGOUT, {serverUrl, removeServer: true});
            expect(EphemeralStore.setSilentLogout).toHaveBeenCalledWith(serverUrl);
            mockEmit.mockRestore();
        });

        it('should recreate the client when a previous blocked sign-in invalidated it', async () => {
            const getClientSpy = jest.spyOn(NetworkManager, 'getClient').mockImplementationOnce(() => {
                throw new Error(`${serverUrl} client not found`);
            });
            const createClientSpy = jest.spyOn(NetworkManager, 'createClient').mockResolvedValueOnce(mockClient as any);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(createClientSpy).toHaveBeenCalledWith(serverUrl, undefined, undefined);
            expect(result.failed).toBe(false);
            getClientSpy.mockRestore();
            createClientSpy.mockRestore();
        });

        it.each(['enrolled', 'failed', 'timeout'])('should keep the session when enrollment ends as %s', async (outcome) => {
            IntuneManager.enrollAndWait.mockResolvedValue(outcome);
            const mockEmit = jest.spyOn(DeviceEventEmitter, 'emit').mockImplementation(() => true);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(false);
            expect(mockEmit).not.toHaveBeenCalledWith(Events.SERVER_LOGOUT, expect.anything());
            mockEmit.mockRestore();
        });

        it('should handle generic server errors', async () => {
            const error = {status_code: 500, message: 'Internal server error'};
            mockClient.loginByIntune.mockRejectedValueOnce(error);

            const result = await nativeEntraLogin(serverUrl, serverDisplayName, serverIdentifier, intuneScope);

            expect(result.failed).toBe(true);
            expect(result.error).toEqual(error);
        });
    });
});
