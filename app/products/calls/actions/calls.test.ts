// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'assert';

import CallsNative from '@mattermost/calls-native';
import {act, renderHook} from '@testing-library/react-native';
import {router} from 'expo-router';
import {createIntl} from 'react-intl';
import {Alert} from 'react-native';

import * as CallsActions from '@calls/actions';
import {getConnectionForTesting, joinCallAndOpenCallScreen, leaveCallConfirmation, switchToCallThread} from '@calls/actions/calls';
import * as Permissions from '@calls/actions/permissions';
import {expectPhoneCallOutcome, needsRecordingWillBePostedAlert, needsRecordingErrorAlert} from '@calls/alerts';
import {userLeftChannelErr, userRemovedFromChannelErr} from '@calls/errors';
import {mirrorMuteToNativeCall} from '@calls/native_call';
import {clearNativeCallMapping, setNativeCallMapping} from '@calls/native_call_mappings';
import * as State from '@calls/state';
import {
    myselfLeftCall,
    newCurrentCall,
    setCallsConfig,
    setCallsState,
    setChannelsWithCalls,
    setCurrentCall,
    useCallsConfig,
    useCallsState,
    useChannelsWithCalls,
    useCurrentCall,
    userJoinedCall,
    getCallsConfig,
    getCallsState,
    getCurrentCall,
} from '@calls/state';
import * as StateActions from '@calls/state/actions';
import {
    type Call,
    type CallsState,
    CallsTransport,
    type ChannelsWithCalls,
    type CurrentCall,
    AudioDevice,
    DefaultCall,
    DefaultCallsConfig,
    DefaultCallsState,
    DefaultCurrentCall,
} from '@calls/types/calls';
import {errorAlert, getCallsTransport} from '@calls/utils';
import {General, Screens} from '@constants';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import {getChannelById} from '@queries/servers/channel';
import {dismissAllRoutesAndPopToScreen} from '@screens/navigation';
import EphemeralStore from '@store/ephemeral_store';
import TestHelper from '@test/test_helper';

import type {CallJobState, CallsVersionInfo} from '@mattermost/calls/lib/types';

const mockClient = {
    callsPluginId: 'com.mattermost.calls',
    getCalls: jest.fn(() => [
        {
            call: {
                sessions: {
                    session1: {session_id: 'session1', user_id: 'user-1', unmuted: true},
                    session2: {session_id: 'session1', user_id: 'user-1', unmuted: false},
                },
                start_at: 123,
                screen_sharing_id: '',
                thread_id: 'thread-1',
            },
            channel_id: 'channel-1',
            enabled: true,
        },
    ]),
    hostMake: jest.fn(),
    hostMute: jest.fn(),
    hostMuteOthers: jest.fn(),
    hostScreenOff: jest.fn(),
    hostLowerHand: jest.fn(),
    hostRemove: jest.fn(),
    endCall: jest.fn(),
    getCallsConfig: jest.fn(),
    getCallForChannel: jest.fn(),
    getVersion: jest.fn((): CallsVersionInfo => ({version: '1.0.0'})),
    getPluginsManifests: jest.fn(() => (
        [
            {id: 'playbooks'},
            {id: 'com.mattermost.calls'},
        ]
    )),
    enableChannelCalls: jest.fn(),
    startCallRecording: jest.fn(),
    stopCallRecording: jest.fn(),
    dismissCall: jest.fn(),
};

jest.mock('@calls/connection', () => ({
    newCallConnection: jest.fn(async (serverURL, target, onClose, onChannelResolved) => {
        if (target.type === 'channel') {
            await onChannelResolved(target.channelID);
        }
        return {
            disconnect: jest.fn((err?: Error) => onClose(err)),
            mute: jest.fn(),
            unmute: jest.fn(),
            waitForPeerConnection: jest.fn(() => Promise.resolve('session-id')),
            initializeVoiceTrack: jest.fn(),
            sendReaction: jest.fn(),
            setUserSelectedAudioRoute: jest.fn(),
        };
    }),
}));

jest.mock('@actions/remote/channel', () => ({
    ...jest.requireActual('@actions/remote/channel'),
    fetchMyChannel: jest.fn(() => Promise.resolve({})),
}));

jest.mock('@calls/native_call', () => ({
    endNativeCall: jest.fn(),
    getNativeCallUUIDForCall: jest.requireActual('@calls/native_call_mappings').getNativeCallUUIDForCall,
    registerOutgoingNativeCall: jest.fn(),
    reportNativeCallConnected: jest.fn(),
    mirrorMuteToNativeCall: jest.fn(),
}));

jest.mock('@actions/remote/thread', () => ({
    updateThreadFollowing: jest.fn(() => Promise.resolve({})),
}));

jest.mock('@queries/servers/thread', () => ({
    getThreadById: jest.fn(() => Promise.resolve({
        isFollowing: false,
    })),
}));

jest.mock('@calls/alerts', () => {
    const alerts = jest.requireActual('../alerts');
    return {
        expectPhoneCallOutcome: jest.fn(),
        needsRecordingErrorAlert: jest.fn(),
        needsRecordingWillBePostedAlert: jest.fn(),
        showErrorAlertOnClose: alerts.showErrorAlertOnClose,
        leaveAndJoinWithAlert: alerts.leaveAndJoinWithAlert,
        endCallConfirmationAlert: alerts.endCallConfirmationAlert,
    };
});

jest.mock('@calls/utils');

jest.mock('@actions/remote/session', () => ({
    forceLogoutIfNecessary: jest.fn(),
}));

jest.mock('@queries/servers/user', () => ({
    getCurrentUser: jest.fn(),
}));

jest.mock('@screens/navigation', () => ({
    ...jest.requireActual('@screens/navigation'),
    dismissAllRoutesAndPopToScreen: jest.fn(),
}));

jest.mock('@queries/servers/channel', () => ({
    getChannelById: jest.fn(),
}));

const addFakeCall = (serverUrl: string, channelId: string) => {
    const call: Call = {
        id: 'call',
        sessions: {
            a23456abcdefghijklmnopqrs: {
                sessionId: 'a23456abcdefghijklmnopqrs',
                userId: 'xohi8cki9787fgiryne716u84o',
                muted: false,
                raisedHand: 0,
            },
            a12345667890bcdefghijklmn1: {
                sessionId: 'a12345667890bcdefghijklmn1',
                userId: 'xohi8cki9787fgiryne716u84o',
                muted: true,
                raisedHand: 0,
            },
            a12345667890bcdefghijklmn2: {
                sessionId: 'a12345667890bcdefghijklmn2',
                userId: 'xohi8cki9787fgiryne716u84o',
                muted: false,
                raisedHand: 0,
            },
            a12345667890bcdefghijklmn3: {
                sessionId: 'a12345667890bcdefghijklmn3',
                userId: 'xohi8cki9787fgiryne716u84o',
                muted: true,
                raisedHand: 0,
            },
            a12345667890bcdefghijklmn4: {
                sessionId: 'a12345667890bcdefghijklmn4',
                userId: 'xohi8cki9787fgiryne716u84o',
                muted: false,
                raisedHand: 0,
            },
            a12345667890bcdefghijklmn5: {
                sessionId: 'a12345667890bcdefghijklmn5',
                userId: 'xohi8cki9787fgiryne716u84o',
                muted: true,
                raisedHand: 0,
            },
        },
        channelId,
        startTime: (new Date()).getTime(),
        screenOn: '',
        threadId: 'abcd1234567',
        ownerId: 'xohi8cki9787fgiryne716u84o',
        hostId: 'xohi8cki9787fgiryne716u84o',
        dismissed: {},
    };
    act(() => {
        State.setCallsState(serverUrl, {myUserId: 'myUserId', calls: {}, enabled: {}});
        State.callStarted(serverUrl, call);
    });
};

describe('Actions.Calls', () => {
    const {newCallConnection} = require('@calls/connection');
    const {updateThreadFollowing} = require('@actions/remote/thread');

    // @ts-ignore
    NetworkManager.getClient = () => mockClient;
    jest.spyOn(Permissions, 'hasMicrophonePermission').mockReturnValue(Promise.resolve(true));

    beforeAll(async () => {
        await DatabaseManager.init(['server1']);

        // create subjects
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useChannelsWithCalls('server1'), useCurrentCall(), useCallsConfig('server1')];
        });

        assert.deepEqual(result.current[0], DefaultCallsState);
        assert.deepEqual(result.current[1], {});
        assert.deepEqual(result.current[2], null);
        assert.deepEqual(result.current[3], DefaultCallsConfig);
    });

    beforeEach(() => {
        jest.mocked(expectPhoneCallOutcome).mockClear();
        newCallConnection.mockClear();
        updateThreadFollowing.mockClear();
        mockClient.getCalls.mockClear();
        mockClient.getPluginsManifests.mockClear();
        mockClient.getPluginsManifests = jest.fn(() => (
            [
                {id: 'playbooks'},
                {id: 'com.mattermost.calls'},
            ]
        ));
        mockClient.enableChannelCalls.mockClear();
        mockClient.callsPluginId = 'com.mattermost.calls';

        // Reset rather than clear: tests that set a persistent channel here must not leak it
        // into the tests that follow.
        jest.mocked(getChannelById).mockReset();

        // reset to default state for each test
        act(() => {
            setCallsState('server1', DefaultCallsState);
            setChannelsWithCalls('server1', {});
            setCurrentCall(null);
            setCallsConfig('server1', {...DefaultCallsConfig, EnableRinging: true});
        });
    });

    const forceLogout = require('@actions/remote/session').forceLogoutIfNecessary;
    const forceLogoutError = {status_code: 401};

    it('joinCall', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');
        const setCurrentCallConnectedMock = jest.spyOn(StateActions, 'setCurrentCallConnected');

        let response: { data?: string };
        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));

            expect(setCurrentCallConnectedMock).toHaveBeenCalledWith('channel-id', 'session-id');

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        assert.equal(response!.data, 'channel-id');
        expect(expectPhoneCallOutcome).not.toHaveBeenCalled();
        assert.equal((result.current[1] as CurrentCall).channelId, 'channel-id');
        expect(newCallConnection).toHaveBeenCalled();
        expect(newCallConnection.mock.calls[0][1]).toEqual({type: 'channel', channelID: 'channel-id'});
        expect(updateThreadFollowing).toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall();
        });

        // Test error case
        const {endNativeCall} = require('@calls/native_call');
        endNativeCall.mockClear();
        newCallConnection.mockRejectedValueOnce(forceLogoutError);
        await act(async () => {
            await expect(CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }))).resolves.toStrictEqual({error: forceLogoutError});
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
            expect(endNativeCall).toHaveBeenCalledWith('server1', 'channel-id', 'failed');
        });

        // Test failure to connect case
        const connection = {
            disconnect: jest.fn(),
            waitForPeerConnection: jest.fn().mockRejectedValueOnce(new Error('failed to connect')),
        };
        newCallConnection.mockResolvedValueOnce(connection);

        await act(async () => {
            const res = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));
            expect(res).toStrictEqual({error: 'unable to connect to the voice call: Error: failed to connect'});
            expect(connection.disconnect).toHaveBeenCalled();
            expect(expectPhoneCallOutcome).not.toHaveBeenCalled();
        });
    });

    describe('joinCall with a phone target', () => {
        const intl = createIntl({locale: 'en', messages: {}});
        const phone = {number: '+15551234567'};

        it('should create the current call on the resolved channel and name the CallKit entry after the number', async () => {
            const {registerOutgoingNativeCall} = require('@calls/native_call');
            jest.mocked(getChannelById).mockResolvedValue({id: 'bot-dm'} as never);
            newCallConnection.mockImplementationOnce(async (_url: string, _target: unknown, _onClose: unknown, onChannelResolved: (id: string) => Promise<void>) => {
                await onChannelResolved('bot-dm');
                State.setCallForChannel('server1', 'bot-dm', {...DefaultCall, id: 'phone-call-id', channelId: 'bot-dm'});
                return {disconnect: jest.fn(), waitForPeerConnection: jest.fn(() => Promise.resolve('session-id'))};
            });

            let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
            await act(async () => {
                res = await CallsActions.joinCall('server1', {type: 'phone', phone}, 'myUserId', true, intl, undefined, undefined, {startedByMe: true});
            });

            expect(expectPhoneCallOutcome).toHaveBeenCalledWith('server1', 'phone-call-id', intl);

            expect(res!).toEqual({data: 'bot-dm'});
            expect(getCurrentCall()?.channelId).toBe('bot-dm');
            expect(registerOutgoingNativeCall).toHaveBeenCalledWith('server1', 'bot-dm', undefined, '+15551234567');
        });

        it('should return the error without ending a native call when the connection rejects before the channel resolves', async () => {
            const {endNativeCall} = require('@calls/native_call');
            endNativeCall.mockClear();
            const error = new Error('invalid_number');
            newCallConnection.mockRejectedValueOnce(error);

            let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
            await act(async () => {
                res = await CallsActions.joinCall('server1', {type: 'phone', phone}, 'myUserId', true, intl);
            });

            expect(res!).toEqual({error});
            expect(endNativeCall).not.toHaveBeenCalled();
            expect(getCurrentCall()).toBeNull();
        });

        it('should clear the current call when the connection rejects after the channel resolves', async () => {
            const error = new Error('connect failed');
            jest.mocked(getChannelById).mockResolvedValue({id: 'bot-dm'} as never);
            newCallConnection.mockImplementationOnce(async (_url: string, _target: unknown, _onClose: unknown, onChannelResolved: (id: string) => Promise<void>) => {
                await onChannelResolved('bot-dm');
                throw error;
            });

            let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
            await act(async () => {
                res = await CallsActions.joinCall('server1', {type: 'phone', phone}, 'myUserId', true, intl);
            });

            expect(res!).toEqual({error});
            expect(getCurrentCall()).toBeNull();
        });

        it('should keep a different current call when the connection rejects after the channel resolves', async () => {
            jest.mocked(getChannelById).mockResolvedValue({id: 'bot-dm'} as never);
            newCallConnection.mockImplementationOnce(async (_url: string, _target: unknown, _onClose: unknown, onChannelResolved: (id: string) => Promise<void>) => {
                await onChannelResolved('bot-dm');
                newCurrentCall('server1', 'other-channel', 'myUserId', CallsTransport.LiveKit);
                throw new Error('connect failed');
            });

            await act(async () => {
                await CallsActions.joinCall('server1', {type: 'phone', phone}, 'myUserId', true, intl);
            });

            expect(getCurrentCall()?.channelId).toBe('other-channel');
        });
    });

    describe('joinCall answering a native call', () => {
        const intl = createIntl({locale: 'en', messages: {}});
        const target = {type: 'channel' as const, channelID: 'channel-id', expectedPostID: 'post-id'};

        beforeEach(() => {
            setNativeCallMapping('native-uuid', {serverUrl: 'server1', channelId: 'channel-id', postId: 'post-id', threadId: ''});
        });

        afterEach(() => {
            clearNativeCallMapping('native-uuid');
        });

        it('should not start a new call when call_end ends the answered call before the join is sent', async () => {
            const {registerOutgoingNativeCall} = require('@calls/native_call');
            registerOutgoingNativeCall.mockClear();

            // call_end lands while joinCall awaits the plugin check, ending the native call.
            mockClient.getPluginsManifests = jest.fn(() => {
                clearNativeCallMapping('native-uuid');
                return [{id: 'com.mattermost.calls'}];
            });

            let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
            await act(async () => {
                res = await CallsActions.joinCall('server1', target, 'myUserId', true, intl);
            });

            expect(res!.error).toBeDefined();
            expect(registerOutgoingNativeCall).not.toHaveBeenCalled();
            expect(getCurrentCall()).toBeNull();
            expect(getConnectionForTesting()).toBeNull();
        });

        it('should join the call and send the expected post while the answered call is ongoing', async () => {
            addFakeCall('server1', 'channel-id');

            let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
            await act(async () => {
                res = await CallsActions.joinCall('server1', target, 'myUserId', true, intl);
            });

            expect(res!).toEqual({data: 'channel-id'});
            expect(newCallConnection.mock.calls[0][1]).toEqual(target);
            expect(getCurrentCall()?.channelId).toBe('channel-id');

            await act(async () => {
                CallsActions.leaveCall();
            });
        });
    });

    it('leaveCall', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');
        expect(getConnectionForTesting()).toBe(null);

        let response: { data?: string };
        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
            userJoinedCall('server1', 'channel-id', 'myUserId', 'mySessionId');
        });
        assert.equal(response!.data, 'channel-id');
        assert.equal((result.current[1] as CurrentCall | null)?.channelId, 'channel-id');

        expect(getConnectionForTesting()!.disconnect).not.toHaveBeenCalled();
        const disconnectMock = getConnectionForTesting()!.disconnect;

        await act(async () => {
            CallsActions.leaveCall();

            // because disconnect is mocked
            myselfLeftCall();
        });

        expect(disconnectMock).toHaveBeenCalled();
        expect(getConnectionForTesting()).toBe(null);
        assert.equal((result.current[1] as CurrentCall | null), null);
    });

    it('should create the current call and its connection on the transport of the reloaded config', async () => {
        jest.mocked(getCallsTransport).mockImplementation(jest.requireActual('@calls/utils').getCallsTransport);
        addFakeCall('server1', 'channel-id');
        act(() => {
            setCallsConfig('server1', {...DefaultCallsConfig, version: {version: '1.12.5'}, last_retrieved_at: Date.now()});
        });
        mockClient.getVersion.mockReturnValueOnce({version: '2.0.0'});

        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({locale: 'en', messages: {}}));
        });

        expect(newCallConnection.mock.calls[0][7]).toBe(CallsTransport.LiveKit);
        expect(getCurrentCall()?.transport).toBe(CallsTransport.LiveKit);
        jest.mocked(getCallsTransport).mockReset();

        await act(async () => {
            CallsActions.leaveCall();
        });
    });

    it('should fail the join before creating the current call when the config reload fails', async () => {
        const {registerOutgoingNativeCall} = require('@calls/native_call');
        registerOutgoingNativeCall.mockClear();
        addFakeCall('server1', 'channel-id');
        const configError = new Error('config failed');
        mockClient.getCallsConfig.mockRejectedValueOnce(configError);

        let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
        await act(async () => {
            res = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({locale: 'en', messages: {}}));
        });

        expect(res!).toStrictEqual({error: configError});
        expect(getCurrentCall()).toBeNull();
        expect(registerOutgoingNativeCall).not.toHaveBeenCalled();
        expect(newCallConnection).not.toHaveBeenCalled();
    });

    it('should fail the join before creating the current call when the plugin version is unknown', async () => {
        addFakeCall('server1', 'channel-id');
        mockClient.getVersion.mockReturnValueOnce({});

        let res: Awaited<ReturnType<typeof CallsActions.joinCall>>;
        await act(async () => {
            res = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({locale: 'en', messages: {}}));
        });

        expect(res!).toStrictEqual({error: 'unable to determine calls plugin version'});
        expect(getCurrentCall()).toBeNull();
        expect(newCallConnection).not.toHaveBeenCalled();
    });

    it('should leave immediately for non-hosts without showing an alert', async () => {
        // setup
        addFakeCall('server1', 'channel-id');
        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
            userJoinedCall('server1', 'channel-id', 'myUserId', 'mySessionId');
        });

        const disconnectMock = getConnectionForTesting()!.disconnect;
        const mockAlert = jest.spyOn(Alert, 'alert');
        const leaveCb = jest.fn();

        await act(async () => {
            await leaveCallConfirmation(
                createIntl({locale: 'en', messages: {}}),
                true,
                false,
                false,
                'server1',
                'channel-id',
                leaveCb,
            );
        });

        expect(mockAlert).not.toHaveBeenCalled();
        expect(disconnectMock).toHaveBeenCalled();
        expect(leaveCb).toHaveBeenCalled();
    });

    const joinCallInChannel = async (channelType: ChannelType) => {
        jest.mocked(getChannelById).mockResolvedValue(TestHelper.fakeChannelModel({
            id: 'channel-id',
            type: channelType,
        }));

        addFakeCall('server1', 'channel-id');
        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
            userJoinedCall('server1', 'channel-id', 'myUserId', 'mySessionId');
        });
    };

    it('should leave immediately in a DM even for the host', async () => {
        await joinCallInChannel(General.DM_CHANNEL);

        const disconnectMock = getConnectionForTesting()?.disconnect;
        expect(disconnectMock).toBeDefined();
        const mockAlert = jest.spyOn(Alert, 'alert');
        const leaveCb = jest.fn();

        await act(async () => {
            await leaveCallConfirmation(
                createIntl({locale: 'en', messages: {}}),
                true,
                false,
                true,
                'server1',
                'channel-id',
                leaveCb,
            );
        });

        expect(mockAlert).not.toHaveBeenCalled();
        expect(disconnectMock).toHaveBeenCalled();
        expect(leaveCb).toHaveBeenCalled();
        mockAlert.mockRestore();
    });

    it('should still ask the host in a channel call', async () => {
        await joinCallInChannel(General.OPEN_CHANNEL);

        const disconnectMock = getConnectionForTesting()?.disconnect;
        expect(disconnectMock).toBeDefined();
        const leaveCb = jest.fn();

        // Press "Cancel", which is the first button on both platforms.
        const mockAlert = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
            buttons?.[0].onPress?.();
        });

        await act(async () => {
            await leaveCallConfirmation(
                createIntl({locale: 'en', messages: {}}),
                true,
                false,
                true,
                'server1',
                'channel-id',
                leaveCb,
            );
        });

        expect(mockAlert).toHaveBeenCalled();
        expect(disconnectMock).not.toHaveBeenCalled();
        expect(leaveCb).not.toHaveBeenCalled();
        mockAlert.mockRestore();

        // Cancelling kept the call, so tear it down for the tests that follow.
        await act(async () => {
            CallsActions.leaveCall();
            myselfLeftCall();
        });
    });

    it('muteMyself', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');
        expect(getConnectionForTesting()).toBe(null);

        let response: { data?: string };
        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
            userJoinedCall('server1', 'channel-id', 'myUserId', 'mySessionId');
        });
        assert.equal(response!.data, 'channel-id');
        assert.equal((result.current[1] as CurrentCall | null)?.channelId, 'channel-id');

        await act(async () => {
            CallsActions.muteMyself();
        });

        expect(getConnectionForTesting()!.mute).toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall();
        });
    });

    it('unmuteMyself', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');
        expect(getConnectionForTesting()).toBe(null);

        let response: { data?: string };
        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'mysUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
            userJoinedCall('server1', 'channel-id', 'myUserId', 'mySessionId');
        });
        assert.equal(response!.data, 'channel-id');
        assert.equal((result.current[1] as CurrentCall | null)?.channelId, 'channel-id');

        await act(async () => {
            CallsActions.unmuteMyself();
        });

        expect(getConnectionForTesting()!.unmute).toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall();
        });
    });

    it.each([
        [true, 'mute', 'unmute'],
        [false, 'unmute', 'mute'],
    ] as const)('applyNativeCallMute(%s) calls connection.%s without mirroring back to the native call', async (muted, called, notCalled) => {
        renderHook(() => useCurrentCall());
        addFakeCall('server1', 'channel-id');
        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({locale: 'en', messages: {}}));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        await act(async () => {
            CallsActions.applyNativeCallMute(muted);
        });

        expect(getConnectionForTesting()![called]).toHaveBeenCalled();
        expect(getConnectionForTesting()![notCalled]).not.toHaveBeenCalled();
        expect(mirrorMuteToNativeCall).not.toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall();
        });
    });

    it('loadCalls', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useChannelsWithCalls('server1'), useCurrentCall()];
        });

        // Test successful case
        let successResult: Awaited<ReturnType<typeof CallsActions.loadCalls>>;
        await act(async () => {
            successResult = await CallsActions.loadCalls('server1', 'userId1');
        });
        expect(successResult!.data).toBeDefined();
        expect(mockClient.getCalls).toHaveBeenCalled();
        assert.equal((result.current[0] as CallsState).calls['channel-1'].channelId, 'channel-1');
        assert.equal((result.current[0] as CallsState).enabled['channel-1'], true);
        assert.equal((result.current[1] as ChannelsWithCalls)['channel-1'], true);
        assert.equal((result.current[2] as CurrentCall | null), null);

        // Test error case
        mockClient.getCalls = jest.fn().mockRejectedValueOnce(forceLogoutError);

        await act(async () => {
            const errorResult = await CallsActions.loadCalls('server1', 'userId1');
            expect(errorResult.error).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('loadCalls fails from server', async () => {
        const expectedCallsState: CallsState = {
            myUserId: 'userId1',
            calls: {},
            enabled: {},
        };

        // setup
        const oldGetCalls = mockClient.getCalls;

        // @ts-ignore
        mockClient.getCalls = jest.fn(() => null);

        const {result} = renderHook(() => {
            return [useCallsState('server1'), useChannelsWithCalls('server1'), useCurrentCall()];
        });

        await act(async () => {
            await CallsActions.loadCalls('server1', 'userId1');
        });
        expect(mockClient.getCalls).toHaveBeenCalled();
        assert.deepEqual((result.current[0] as CallsState), expectedCallsState);
        assert.deepEqual((result.current[1] as ChannelsWithCalls), {});
        assert.equal((result.current[2] as CurrentCall | null), null);

        mockClient.getCalls = oldGetCalls;
    });

    it('loadConfig', async () => {
        // setup
        const {result} = renderHook(() => useCallsConfig('server1'));

        // Test successful case
        let successResult: Awaited<ReturnType<typeof CallsActions.loadConfig>>;
        await act(async () => {
            mockClient.getCallsConfig.mockReturnValueOnce({DefaultEnabled: true, AllowEnableCalls: true});
            successResult = await CallsActions.loadConfig('server1', false, 'Server Switch');
        });
        expect(successResult!.data).toBeDefined();
        expect(mockClient.getCallsConfig).toHaveBeenCalledWith('Server Switch');
        assert.equal(result.current.DefaultEnabled, true);
        assert.equal(result.current.AllowEnableCalls, true);

        // Test successful retrival from cache
        await act(async () => {
            expect(mockClient.getCallsConfig).toHaveBeenCalledTimes(1);
            successResult = await CallsActions.loadConfig('server1', false, 'Server Switch');
            expect(successResult.data).toBeDefined();
            expect(mockClient.getCallsConfig).toHaveBeenCalledTimes(1);
        });

        // Test error case
        mockClient.getCallsConfig.mockRejectedValueOnce(forceLogoutError);

        const errorResult = await CallsActions.loadConfig('server1', true, 'Server Switch');
        expect(errorResult.error).toBe(forceLogoutError);
        expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
    });

    it('loadConfig keeps the cached version when the version fetch returns none', async () => {
        act(() => {
            setCallsConfig('server1', {...DefaultCallsConfig, version: {version: '2.0.0'}});
        });
        mockClient.getVersion.mockReturnValueOnce({});

        await act(async () => {
            await CallsActions.loadConfig('server1', true);
        });

        expect(getCallsConfig('server1').version).toStrictEqual({version: '2.0.0'});
    });

    it('enableChannelCalls', async () => {
        const {result} = renderHook(() => useCallsState('server1'));

        // Test successful case
        assert.equal(result.current.enabled['channel-1'], undefined);
        mockClient.enableChannelCalls.mockReturnValueOnce({enabled: true});
        let enableResult: Awaited<ReturnType<typeof CallsActions.enableChannelCalls>>;
        await act(async () => {
            enableResult = await CallsActions.enableChannelCalls('server1', 'channel-1', true);
        });
        expect(enableResult!).toEqual({});
        expect(mockClient.enableChannelCalls).toHaveBeenCalledWith('channel-1', true);
        assert.equal(result.current.enabled['channel-1'], true);

        // Test error case
        mockClient.enableChannelCalls.mockRejectedValueOnce(forceLogoutError);

        await act(async () => {
            const errorResult = await CallsActions.enableChannelCalls('server1', 'channel-1', true);
            expect(errorResult.error).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('disableChannelCalls', async () => {
        const {result} = renderHook(() => useCallsState('server1'));
        assert.equal(result.current.enabled['channel-1'], undefined);
        mockClient.enableChannelCalls.mockReturnValueOnce({enabled: true});
        await act(async () => {
            await CallsActions.enableChannelCalls('server1', 'channel-1', true);
        });
        expect(mockClient.enableChannelCalls).toHaveBeenCalledWith('channel-1', true);
        assert.equal(result.current.enabled['channel-1'], true);
        mockClient.enableChannelCalls.mockReturnValueOnce({enabled: false});
        await act(async () => {
            await CallsActions.enableChannelCalls('server1', 'channel-1', false);
        });
        expect(mockClient.enableChannelCalls).toHaveBeenCalledWith('channel-1', false);
        assert.equal(result.current.enabled['channel-1'], false);
    });

    it('startCallRecording', async () => {
        await act(async () => {
            // Test successful case
            const successResult = await CallsActions.startCallRecording('server1', 'channel-id');
            expect(successResult).toBe(undefined);
            expect(mockClient.startCallRecording).toHaveBeenCalledWith('channel-id');
            expect(needsRecordingErrorAlert).toHaveBeenCalled();

            // Test error case
            mockClient.startCallRecording.mockRejectedValueOnce(forceLogoutError);

            const errorResult = await CallsActions.startCallRecording('server1', 'channel-id');
            expect(errorResult).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('stopCallRecording', async () => {
        await act(async () => {
            // Test successful case
            const successResult = await CallsActions.stopCallRecording('server1', 'channel-id');
            expect(successResult).toBe(undefined);
            expect(mockClient.stopCallRecording).toHaveBeenCalledWith('channel-id');
            expect(needsRecordingErrorAlert).toHaveBeenCalled();
            expect(needsRecordingWillBePostedAlert).toHaveBeenCalled();

            // Test error case
            mockClient.stopCallRecording.mockRejectedValueOnce(forceLogoutError);

            const errorResult = await CallsActions.stopCallRecording('server1', 'channel-id');
            expect(errorResult).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('dismissIncomingCall', async () => {
        // Test successful case
        await act(async () => {
            await CallsActions.dismissIncomingCall('server1', 'channel-id');
        });
        expect(mockClient.dismissCall).toHaveBeenCalledWith('channel-id');

        // Test error case
        mockClient.dismissCall.mockRejectedValueOnce(forceLogoutError);

        const errorResult = await CallsActions.dismissIncomingCall('server1', 'channel-id');
        expect(errorResult).toBe(forceLogoutError);
        expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);

        // Test when ringing is disabled
        act(() => {
            setCallsConfig('server1', {...DefaultCallsConfig, EnableRinging: false});
        });

        const result = await CallsActions.dismissIncomingCall('server1', 'channel-id');
        expect(result).toEqual({});
        expect(mockClient.dismissCall).toHaveBeenCalledTimes(2); // Called twice - success case and error case
    });

    it('hostMake', async () => {
        // Test successful case
        const successResult = await CallsActions.hostMake('server1', 'call1', 'user1');
        expect(successResult).toBe(undefined);
        expect(mockClient.hostMake).toHaveBeenCalledWith('call1', 'user1');

        // Test error case
        mockClient.hostMake.mockRejectedValueOnce(forceLogoutError);

        const errorResult = await CallsActions.hostMake('server1', 'call1', 'user1');
        expect(errorResult).toBe(forceLogoutError);
        expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
    });

    it('hostMuteSession', async () => {
        // Test successful case
        const successfulResult = await CallsActions.hostMuteSession('server1', 'call1', 'session1');
        expect(successfulResult).toBe(undefined);
        expect(mockClient.hostMute).toHaveBeenCalledWith('call1', 'session1');

        // Test error case
        mockClient.hostMute.mockRejectedValueOnce(forceLogoutError);

        const errorResult = await CallsActions.hostMuteSession('server1', 'call1', 'session1');
        expect(errorResult).toBe(forceLogoutError);
        expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
    });

    it('hostMuteOthers', async () => {
        await act(async () => {
            // Test successful case
            const successResult = await CallsActions.hostMuteOthers('server1', 'call1');
            expect(successResult).toBe(undefined);
            expect(mockClient.hostMuteOthers).toHaveBeenCalledWith('call1');

            // Test error case
            mockClient.hostMuteOthers.mockRejectedValueOnce(forceLogoutError);

            const errorResult = await CallsActions.hostMuteOthers('server1', 'call1');
            expect(errorResult).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('hostStopScreenshare', async () => {
        await act(async () => {
            // Test successful case
            const successResult = await CallsActions.hostStopScreenshare('server1', 'call1', 'session1');
            expect(successResult).toBe(undefined);
            expect(mockClient.hostScreenOff).toHaveBeenCalledWith('call1', 'session1');

            // Test error case
            mockClient.hostScreenOff.mockRejectedValueOnce(forceLogoutError);

            const errorResult = await CallsActions.hostStopScreenshare('server1', 'call1', 'session1');
            expect(errorResult).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('hostLowerHand', async () => {
        await act(async () => {
            // Test successful case
            const successResult = await CallsActions.hostLowerHand('server1', 'call1', 'session1');
            expect(successResult).toBe(undefined);
            expect(mockClient.hostLowerHand).toHaveBeenCalledWith('call1', 'session1');

            // Test error case
            mockClient.hostLowerHand.mockRejectedValueOnce(forceLogoutError);

            const errorResult = await CallsActions.hostLowerHand('server1', 'call1', 'session1');
            expect(errorResult).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    it('hostRemove', async () => {
        await act(async () => {
            // Test successful case
            const successResult = await CallsActions.hostRemove('server1', 'call1', 'session1');
            expect(successResult).toBe(undefined);
            expect(mockClient.hostRemove).toHaveBeenCalledWith('call1', 'session1');

            // Test error case
            mockClient.hostRemove.mockRejectedValueOnce(forceLogoutError);

            const errorResult = await CallsActions.hostRemove('server1', 'call1', 'session1');
            expect(errorResult).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    describe('handleCallsSlashCommand', () => {
        const intl = createIntl({locale: 'en', messages: {}});

        beforeEach(() => {
            jest.clearAllMocks();
            act(() => {
                setCallsState('server1', DefaultCallsState);
                setChannelsWithCalls('server1', {});
                setCurrentCall(null);
                setCallsConfig('server1', DefaultCallsConfig);
            });
        });

        it('should handle non-call commands', async () => {
            const result = await CallsActions.handleCallsSlashCommand('/other command', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(result).toEqual({handled: false});
        });

        it('should handle /call without subcommand', async () => {
            const result = await CallsActions.handleCallsSlashCommand('/call', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(result).toEqual({handled: false});
        });

        it('should handle end command', async () => {
            const getCurrentUser = require('@queries/servers/user').getCurrentUser;
            getCurrentUser.mockResolvedValueOnce({
                id: 'user1',
                roles: 'system_admin',
            });

            jest.spyOn(Alert, 'alert');

            await CallsActions.handleCallsSlashCommand('/call end', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(Alert.alert).toHaveBeenCalled();
        });

        it('should handle start command in DM', async () => {
            const result = await CallsActions.handleCallsSlashCommand('/call start Test Call', 'server1', 'channel1', 'D', 'root1', 'user1', intl);
            expect(result).toEqual({handled: true});
        });

        it('should open the call screen when starting a DM call, before it has connected', async () => {
            const getCurrentUser = require('@queries/servers/user').getCurrentUser;
            getCurrentUser.mockResolvedValue({id: 'myUserId', roles: 'system_user'});
            jest.mocked(getChannelById).mockResolvedValue(TestHelper.fakeChannelModel({type: General.DM_CHANNEL}));
            act(() => {
                setCallsState('server1', {...DefaultCallsState, myUserId: 'myUserId'});
                setCallsConfig('server1', {...DefaultCallsConfig, DefaultEnabled: true});
            });

            const result = await CallsActions.handleCallsSlashCommand('/call start', 'server1', 'channel1', General.DM_CHANNEL, '', 'myUserId', intl);

            expect(result).toEqual({handled: true});
            expect(router.push).toHaveBeenCalledWith(expect.objectContaining({pathname: '/(authenticated)/call'}));
            expect(getCurrentCall()?.startedByMe).toBe(true);
        });

        it('should tear the call down again when a DM call cannot be started', async () => {
            // Calls isn't enabled for this user, so doJoinCall bails after the call screen is open.
            const getCurrentUser = require('@queries/servers/user').getCurrentUser;
            getCurrentUser.mockResolvedValue({id: 'myUserId', roles: 'system_user'});
            jest.mocked(getChannelById).mockResolvedValue(TestHelper.fakeChannelModel({type: General.DM_CHANNEL}));
            act(() => {
                setCallsState('server1', {...DefaultCallsState, myUserId: 'myUserId'});
                setCallsConfig('server1', {...DefaultCallsConfig, DefaultEnabled: false});
            });

            await CallsActions.handleCallsSlashCommand('/call start', 'server1', 'channel1', General.DM_CHANNEL, '', 'myUserId', intl);

            expect(router.push).toHaveBeenCalledWith(expect.objectContaining({pathname: '/(authenticated)/call'}));
            expect(getCurrentCall()).toBeNull();
        });

        it('should handle start command with group calls disabled', async () => {
            act(() => {
                setCallsConfig('server1', {...DefaultCallsConfig, DefaultEnabled: false, AllowEnableCalls: false});
            });

            const result = await CallsActions.handleCallsSlashCommand('/call start', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(result.error).toBeDefined();
            expect(result.handled).toBeUndefined();
        });

        it('should handle start command with existing call', async () => {
            act(() => {
                setChannelsWithCalls('server1', {channel1: true});
            });

            const result = await CallsActions.handleCallsSlashCommand('/call start', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(result.error).toBeDefined();
            expect(result.handled).toBeUndefined();
        });

        it('should handle join command', async () => {
            const result = await CallsActions.handleCallsSlashCommand('/call join Test Call', 'server1', 'channel1', 'D', 'root1', 'user1', intl);
            expect(result).toEqual({handled: true});
        });

        it('should handle leave command when in call', async () => {
            act(() => {
                newCurrentCall('server1', 'channel1', 'user1', CallsTransport.Rtcd);
            });

            const result = await CallsActions.handleCallsSlashCommand('/call leave', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(result).toEqual({handled: true});
        });

        it('should handle leave command when not in call', async () => {
            const result = await CallsActions.handleCallsSlashCommand('/call leave', 'server1', 'channel1', 'O', '', 'user1', intl);
            expect(result.error).toBeDefined();
            expect(result.handled).toBeUndefined();
        });

        describe('recording commands', () => {
            beforeEach(() => {
                act(() => {
                    newCurrentCall('server1', 'channel1', 'user1', CallsTransport.Rtcd);
                });
            });

            describe('handleEndCall', () => {
                beforeEach(() => {
                    jest.spyOn(Alert, 'alert');
                });

                afterEach(() => {
                    jest.clearAllMocks();
                });

                it('should show error when user lacks permission', async () => {
                    const getCurrentUser = require('@queries/servers/user').getCurrentUser;
                    getCurrentUser.mockResolvedValueOnce({
                        id: 'user2',
                        roles: 'user',
                    });

                    act(() => {
                        State.setCallsState('server1', {
                            myUserId: 'user2',
                            calls: {
                                channel1: {
                                    hostId: 'user1',
                                } as Call,
                            },
                            enabled: {},
                        });
                    });

                    await CallsActions.handleCallsSlashCommand('/call end', 'server1', 'channel1', 'O', '', 'user2', intl);

                    expect(Alert.alert).toHaveBeenCalledWith(
                        'Error',
                        'You don\'t have permission to end the call. Please ask the call host to end the call.',
                    );
                    expect(mockClient.endCall).not.toHaveBeenCalled();
                });

                it('should end call when user has permission', async () => {
                    const getCurrentUser = require('@queries/servers/user').getCurrentUser;
                    getCurrentUser.mockResolvedValueOnce({
                        id: 'user1',
                        roles: 'system_admin',
                    });

                    (getChannelById as jest.Mock).mockResolvedValueOnce({
                        id: 'channel1',
                        type: 'O',
                        displayName: 'Test Channel',
                    });

                    act(() => {
                        State.setCallsState('server1', {
                            myUserId: 'user1',
                            calls: {
                                channel1: {
                                    id: 'call1',
                                    sessions: {
                                        session1: {
                                            sessionId: 'session1',
                                            userId: 'user1',
                                            muted: false,
                                            raisedHand: 0,
                                        },
                                        session2: {
                                            sessionId: 'session2',
                                            userId: 'user2',
                                            muted: true,
                                            raisedHand: 0,
                                        },
                                    },
                                    channelId: 'channel1',
                                    startTime: (new Date()).getTime(),
                                    screenOn: '',
                                    threadId: 'abcd1234567',
                                    ownerId: 'xohi8cki9787fgiryne716u84o',
                                    hostId: 'xohi8cki9787fgiryne716u84o',
                                    dismissed: {},
                                },
                            },
                            enabled: {},
                        });
                    });

                    await CallsActions.handleCallsSlashCommand('/call end', 'server1', 'channel1', 'O', '', 'user1', intl);

                    // Get the callback from the second button
                    const alertCallback = (Alert.alert as jest.Mock).mock.calls[0][2][1].onPress;
                    await alertCallback();

                    expect(Alert.alert).toHaveBeenCalled();
                    expect(mockClient.endCall).toHaveBeenCalledWith('channel1');
                });
            });

            it('should handle recording without action', async () => {
                const result = await CallsActions.handleCallsSlashCommand('/call recording', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result).toEqual({handled: false});
            });

            it('should handle recording start when already recording', async () => {
                act(() => {
                    setCurrentCall({
                        ...getCurrentCall()!,
                        recState: {
                            init_at: 1,
                            start_at: 2,
                            end_at: 1,
                        } as CallJobState,
                    });
                });

                const result = await CallsActions.handleCallsSlashCommand('/call recording start', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result.error).toBeDefined();
                expect(result.handled).toBeUndefined();
            });

            it('should handle recording start without host permission', async () => {
                act(() => {
                    setCurrentCall({
                        ...getCurrentCall()!,
                        hostId: 'other_user',
                    });
                });

                const result = await CallsActions.handleCallsSlashCommand('/call recording start', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result.error).toBeDefined();
                expect(result.handled).toBeUndefined();
            });

            it('should handle recording start as host', async () => {
                act(() => {
                    setCurrentCall({
                        ...getCurrentCall()!,
                        hostId: 'user1',
                    });
                });

                const result = await CallsActions.handleCallsSlashCommand('/call recording start', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result).toEqual({handled: true});
                expect(mockClient.startCallRecording).toHaveBeenCalled();
            });

            it('should handle recording stop when not recording', async () => {
                const result = await CallsActions.handleCallsSlashCommand('/call recording stop', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result.error).toBeDefined();
                expect(result.handled).toBeUndefined();
            });

            it('should handle recording stop without host permission', async () => {
                act(() => {
                    setCurrentCall({
                        ...getCurrentCall()!,
                        hostId: 'other_user',
                        recState: {
                            init_at: 1,
                            start_at: 2,
                            end_at: 1,
                        } as CallJobState,
                    });
                });

                const result = await CallsActions.handleCallsSlashCommand('/call recording stop', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result.error).toBeDefined();
                expect(result.handled).toBeUndefined();
            });

            it('should handle recording stop as host', async () => {
                act(() => {
                    setCurrentCall({
                        ...getCurrentCall()!,
                        hostId: 'user1',
                        recState: {
                            init_at: 1,
                            start_at: 2,
                            end_at: 1,
                        } as CallJobState,
                    });
                });

                const result = await CallsActions.handleCallsSlashCommand('/call recording stop', 'server1', 'channel1', 'O', '', 'user1', intl);
                expect(result).toEqual({handled: true});
                expect(mockClient.stopCallRecording).toHaveBeenCalled();
            });
        });
    });

    it('loadCallForChannel', async () => {
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useChannelsWithCalls('server1')];
        });

        // Test successful case
        let loadCallResult: Awaited<ReturnType<typeof CallsActions.loadCallForChannel>>;
        await act(async () => {
            mockClient.getCallForChannel.mockReturnValueOnce({
                call: {
                    channel_id: 'channel-1',
                    sessions: [
                        {
                            session_id: 'session-1',
                            user_id: 'user-1',
                            unmuted: false,
                            raised_hand: 0,
                        },
                    ],
                },
                enabled: true});
            loadCallResult = await CallsActions.loadCallForChannel('server1', 'channel-1');
        });
        expect(loadCallResult!.data).toBeDefined();
        expect(mockClient.getCallForChannel).toHaveBeenCalled();
        assert.equal((result.current[0].calls as Dictionary<Call>)['channel-1'].channelId, 'channel-1');
        assert.equal((result.current[0].enabled as Dictionary<boolean>)['channel-1'], true);

        // Test error case
        mockClient.getCallForChannel.mockRejectedValueOnce(forceLogoutError);

        await act(async () => {
            const errorResult = await CallsActions.loadCallForChannel('server1', 'channel-1');
            expect(errorResult.error).toBe(forceLogoutError);
            expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
        });
    });

    describe('on a LiveKit current call', () => {
        const roomSessions = {
            'room-session': {sessionId: 'room-session', userId: 'user-2', muted: false, raisedHand: 0},
        };

        beforeEach(() => {
            act(() => {
                setCurrentCall({...DefaultCurrentCall, serverUrl: 'server1', channelId: 'channel-1', myUserId: 'userId1', sessions: roomSessions, transport: CallsTransport.LiveKit});
            });
        });

        afterEach(() => {
            act(() => {
                setCurrentCall(null);
            });
        });

        it('should keep the room sessions when loading the channel call', async () => {
            mockClient.getCallForChannel.mockReturnValueOnce({
                call: {id: 'call-1', sessions: [{session_id: 'stale-session', user_id: 'user-1', unmuted: false, raised_hand: 0}], start_at: 123, thread_id: 'thread-1'},
                enabled: true,
            });

            await act(async () => {
                await CallsActions.loadCallForChannel('server1', 'channel-1');
            });

            expect(getCallsState('server1').calls['channel-1'].sessions).toEqual(roomSessions);
            expect(getCurrentCall()?.sessions).toEqual(roomSessions);
        });

        it('should keep the room sessions when loading all calls', async () => {
            (mockClient.getCalls as jest.Mock).mockReturnValueOnce([{
                call: {id: 'call-1', sessions: [{session_id: 'stale-session', user_id: 'user-1', unmuted: false, raised_hand: 0}], start_at: 123, thread_id: 'thread-1'},
                channel_id: 'channel-1',
                enabled: true,
            }]);

            await act(async () => {
                await CallsActions.loadCalls('server1', 'userId1');
            });

            expect(getCallsState('server1').calls['channel-1'].sessions).toEqual(roomSessions);
            expect(getCurrentCall()?.sessions).toEqual(roomSessions);
        });
    });

    it('loadConfigAndCalls', async () => {
        // Test successful case - plugin enabled
        const successResult = await CallsActions.loadConfigAndCalls('server1', 'user1');
        expect(successResult).toBeUndefined();
        expect(mockClient.getPluginsManifests).toHaveBeenCalled();
        expect(mockClient.getCallsConfig).toHaveBeenCalledTimes(1);
        expect(mockClient.getCalls).toHaveBeenCalledTimes(1);

        // Test when plugin is disabled
        mockClient.getPluginsManifests.mockReturnValueOnce([{id: 'other-plugin'}]);
        const disabledResult = await CallsActions.loadConfigAndCalls('server1', 'user1');
        expect(disabledResult).toBeUndefined();
        expect(mockClient.getCallsConfig).toHaveBeenCalledTimes(1);
        expect(mockClient.getCalls).toHaveBeenCalledTimes(1);
    });

    it('checkIsCallsPluginEnabled detects the v2 plugin id', async () => {
        mockClient.getPluginsManifests.mockReturnValueOnce([{id: 'com.mattermost.calls_v2'}]);
        const result = await CallsActions.checkIsCallsPluginEnabled('server1');
        expect(result.data).toBe(true);
        expect(mockClient.callsPluginId).toBe('com.mattermost.calls_v2');
    });

    it('checkIsCallsPluginEnabled prefers v2 when both are enabled', async () => {
        mockClient.getPluginsManifests.mockReturnValueOnce([{id: 'com.mattermost.calls'}, {id: 'com.mattermost.calls_v2'}]);
        await CallsActions.checkIsCallsPluginEnabled('server1');
        expect(mockClient.callsPluginId).toBe('com.mattermost.calls_v2');
    });

    it('checkIsCallsPluginEnabled keeps the previous plugin id when none is enabled', async () => {
        mockClient.callsPluginId = 'com.mattermost.calls_v2';
        mockClient.getPluginsManifests.mockReturnValueOnce([]);
        const result = await CallsActions.checkIsCallsPluginEnabled('server1');
        expect(result.data).toBe(false);
        expect(mockClient.callsPluginId).toBe('com.mattermost.calls_v2');
    });

    it('checkIsCallsPluginEnabled', async () => {
        // Test successful case - plugin enabled
        const successResult = await CallsActions.checkIsCallsPluginEnabled('server1');
        expect(successResult.data).toBe(true);
        expect(mockClient.getPluginsManifests).toHaveBeenCalled();

        // Test successful case - plugin disabled
        mockClient.getPluginsManifests.mockReturnValueOnce([{id: 'other-plugin'}]);
        const disabledResult = await CallsActions.checkIsCallsPluginEnabled('server1');
        expect(disabledResult.data).toBe(false);

        // Test error case
        mockClient.getPluginsManifests = jest.fn().mockRejectedValueOnce(forceLogoutError);

        const errorResult = await CallsActions.checkIsCallsPluginEnabled('server1');
        expect(errorResult.error).toBe(forceLogoutError);
        expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
    });

    it('canEndCall', async () => {
        // Test when server cannot be found.
        const result1 = await CallsActions.canEndCall('server2', 'channel-1');
        expect(result1).toBe(false);

        await act(() => {
            State.setCallsState('server1', {
                myUserId: 'user1',
                calls: {
                    'channel-1': {
                        hostId: 'user1',
                    } as Call,
                },
                enabled: {},
            });
        });

        // Test when current user is system admin
        const getCurrentUser = require('@queries/servers/user').getCurrentUser;
        getCurrentUser.mockResolvedValueOnce({
            id: 'user1',
            roles: 'system_admin',
        });

        const result2 = await CallsActions.canEndCall('server1', 'channel-1');
        expect(result2).toBe(true);

        // Test when current user is call host
        getCurrentUser.mockResolvedValueOnce({
            id: 'user1',
            roles: 'user',
        });

        const result3 = await CallsActions.canEndCall('server1', 'channel-1');
        expect(result3).toBe(true);

        // Test when current user is neither admin nor host
        getCurrentUser.mockResolvedValueOnce({
            id: 'user2',
            roles: 'user',
        });

        const result4 = await CallsActions.canEndCall('server1', 'channel-1');
        expect(result4).toBe(false);
    });

    it('getEndCallMessage', async () => {
        const intl = createIntl({
            locale: 'en',
            messages: {},
        });

        // Test when server cannot be found.
        const result1 = await CallsActions.getEndCallMessage('server2', 'channel-1', 'user1', intl);
        expect(result1).toContain('Are you sure you want to end the call?');

        // Test regular channel
        (getChannelById as jest.Mock).mockResolvedValueOnce({
            id: 'channel-1',
            type: 'O',
            displayName: 'Test Channel',
        });

        act(() => {
            State.setCallsState('server1', {
                myUserId: 'user1',
                calls: {
                    'channel-1': {
                        id: 'call1',
                        sessions: {
                            session1: {
                                sessionId: 'a23456abcdefghijklmnopqrs',
                                userId: 'xohi8cki9787fgiryne716u84o',
                                muted: false,
                                raisedHand: 0,
                            },
                            session2: {
                                sessionId: 'a12345667890bcdefghijklmn1',
                                userId: 'xohi8cki9787fgiryne716u84o',
                                muted: true,
                                raisedHand: 0,
                            },
                        },
                        channelId: 'channel-1',
                        startTime: (new Date()).getTime(),
                        screenOn: '',
                        threadId: 'abcd1234567',
                        ownerId: 'xohi8cki9787fgiryne716u84o',
                        hostId: 'xohi8cki9787fgiryne716u84o',
                        dismissed: {},
                    },
                },
                enabled: {},
            });
        });

        const result2 = await CallsActions.getEndCallMessage('server1', 'channel-1', 'user1', intl);
        expect(result2).toContain('2 participants');
        expect(result2).toContain('Test Channel');

        act(() => {
            State.setCallsState('server1', {
                myUserId: 'user1',
                calls: {
                    'channel-2': {
                        id: 'call1',
                        sessions: {
                            session1: {
                                sessionId: 'a23456abcdefghijklmnopqrs',
                                userId: 'xohi8cki9787fgiryne716u84o',
                                muted: false,
                                raisedHand: 0,
                            },
                            session2: {
                                sessionId: 'a12345667890bcdefghijklmn1',
                                userId: 'xohi8cki9787fgiryne716u84o',
                                muted: true,
                                raisedHand: 0,
                            },
                        },
                        channelId: 'channel-2',
                        startTime: (new Date()).getTime(),
                        screenOn: '',
                        threadId: 'abcd1234567',
                        ownerId: 'xohi8cki9787fgiryne716u84o',
                        hostId: 'xohi8cki9787fgiryne716u84o',
                        dismissed: {},
                    },
                },
                enabled: {},
            });
        });

        // Test DM channel
        (getChannelById as jest.Mock).mockResolvedValueOnce({
            id: 'channel-2',
            type: 'D',
            displayName: 'User Two',
        });

        const result3 = await CallsActions.getEndCallMessage('server1', 'channel-2', 'user1', intl);
        expect(result3).toBe('Are you sure you want to end the call with User Two?');
    });

    it('endCall', async () => {
        // Test successful case
        const successResult = await CallsActions.endCall('server1', 'channel-1');
        expect(successResult).toBe(undefined);
        expect(mockClient.endCall).toHaveBeenCalledWith('channel-1');

        // Test error case
        mockClient.endCall.mockRejectedValueOnce(forceLogoutError);

        await expect(CallsActions.endCall('server1', 'channel-1')).rejects.toBe(forceLogoutError);
        expect(forceLogout).toHaveBeenCalledWith('server1', forceLogoutError);
    });

    it('should not pin the route when setPreferredAudioRoute is called without fromUser', async () => {
        addFakeCall('server1', 'channel-id');
        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({locale: 'en', messages: {}}));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        await CallsActions.setPreferredAudioRoute(AudioDevice.Bluetooth);

        expect(CallsNative.setAudioRoute).toHaveBeenCalledWith('BLUETOOTH');
        expect(getConnectionForTesting()?.setUserSelectedAudioRoute).not.toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall();
        });
    });

    it('should pin the route when setPreferredAudioRoute is called with fromUser', async () => {
        addFakeCall('server1', 'channel-id');
        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({locale: 'en', messages: {}}));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        await CallsActions.setPreferredAudioRoute(AudioDevice.Bluetooth, true);

        expect(CallsNative.setAudioRoute).toHaveBeenCalledWith('BLUETOOTH');
        expect(getConnectionForTesting()?.setUserSelectedAudioRoute).toHaveBeenCalledWith(AudioDevice.Bluetooth);

        await act(async () => {
            CallsActions.leaveCall();
        });
    });

    it('initializeVoiceTrack', async () => {
        renderHook(() => useCurrentCall());
        addFakeCall('server1', 'channel-id');

        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        CallsActions.initializeVoiceTrack();
        expect(getConnectionForTesting()?.initializeVoiceTrack).toHaveBeenCalled();
    });

    it('sendReaction', async () => {
        renderHook(() => useCurrentCall());
        addFakeCall('server1', 'channel-id');

        await act(async () => {
            await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, createIntl({
                locale: 'en',
                messages: {},
            }));
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        const emoji = {name: 'smile', unified: '1f604'};
        CallsActions.sendReaction(emoji);
        expect(getConnectionForTesting()?.sendReaction).toHaveBeenCalledWith(emoji);
    });

    it('userLeftChannelErr', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');

        let response: { data?: string };

        const intl = createIntl({
            locale: 'en',
            messages: {},
        });
        intl.formatMessage = jest.fn();

        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, intl);

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        assert.equal(response!.data, 'channel-id');
        assert.equal((result.current[1] as CurrentCall).channelId, 'channel-id');
        expect(newCallConnection).toHaveBeenCalled();
        expect(newCallConnection.mock.calls[0][1]).toEqual({type: 'channel', channelID: 'channel-id'});
        expect(updateThreadFollowing).toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall(userLeftChannelErr);
        });

        expect(intl.formatMessage).toHaveBeenCalledWith({
            id: 'mobile.calls_user_left_channel_error_title',
            defaultMessage: 'You left the channel',
        });

        expect(intl.formatMessage).toHaveBeenCalledWith({
            id: 'mobile.calls_user_left_channel_error_message',
            defaultMessage: 'You have left the channel, and have been disconnected from the call.',
        });
    });

    it('userRemovedFromChannelErr', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');

        let response: { data?: string };

        const intl = createIntl({
            locale: 'en',
            messages: {},
        });
        intl.formatMessage = jest.fn();

        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, intl);

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        assert.equal(response!.data, 'channel-id');
        assert.equal((result.current[1] as CurrentCall).channelId, 'channel-id');
        expect(newCallConnection).toHaveBeenCalled();
        expect(newCallConnection.mock.calls[0][1]).toEqual({type: 'channel', channelID: 'channel-id'});
        expect(updateThreadFollowing).toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall(userRemovedFromChannelErr);
        });

        expect(intl.formatMessage).toHaveBeenCalledWith({
            id: 'mobile.calls_user_removed_from_channel_error_title',
            defaultMessage: 'You were removed from channel',
        });

        expect(intl.formatMessage).toHaveBeenCalledWith({
            id: 'mobile.calls_user_removed_from_channel_error_message',
            defaultMessage: 'You have been removed from the channel, and have been disconnected from the call.',
        });
    });

    it('generic error on close', async () => {
        // setup
        const {result} = renderHook(() => {
            return [useCallsState('server1'), useCurrentCall()];
        });
        addFakeCall('server1', 'channel-id');

        let response: { data?: string };

        const intl = createIntl({
            locale: 'en',
            messages: {},
        });
        intl.formatMessage = jest.fn();

        await act(async () => {
            response = await CallsActions.joinCall('server1', {type: 'channel', channelID: 'channel-id'}, 'myUserId', true, intl);

            // manually call newCurrentConnection because newCallConnection is mocked
            newCurrentCall('server1', 'channel-id', 'myUserId', CallsTransport.Rtcd);
        });

        assert.equal(response!.data, 'channel-id');
        assert.equal((result.current[1] as CurrentCall).channelId, 'channel-id');
        expect(newCallConnection).toHaveBeenCalled();
        expect(newCallConnection.mock.calls[0][1]).toEqual({type: 'channel', channelID: 'channel-id'});
        expect(updateThreadFollowing).toHaveBeenCalled();

        await act(async () => {
            CallsActions.leaveCall(new Error('generic error'));
        });

        expect(errorAlert).toHaveBeenCalled();
    });

    describe('joinCallAndOpenCallScreen', () => {
        const intl = createIntl({locale: 'en', messages: {}});
        const theirCall: Call = {
            id: 'call-id',
            sessions: {
                theirSession: {sessionId: 'theirSession', userId: 'caller-id', muted: false, raisedHand: 0},
            },
            channelId: 'channel-id',
            startTime: 100,
            screenOn: '',
            threadId: 'thread-id',
            ownerId: 'caller-id',
            hostId: 'caller-id',
            dismissed: {},
        };

        beforeEach(async () => {
            jest.mocked(getChannelById).mockResolvedValue(TestHelper.fakeChannelModel({type: General.DM_CHANNEL}));
            require('@queries/servers/user').getCurrentUser.mockResolvedValue({id: 'myUserId', roles: 'system_user'});

            // Let whatever the tests above left in flight settle first, then seed a channel with a
            // call somebody else started: the join path treats a call the store doesn't know about
            // as a new one, which is a different flow entirely.
            await act(async () => {});
            act(() => {
                setCurrentCall(null);
                setCallsState('server1', {...DefaultCallsState, myUserId: 'myUserId', calls: {'channel-id': theirCall}});
                setChannelsWithCalls('server1', {'channel-id': true});
            });
        });

        it('should open the call screen once we are in the call', async () => {
            const joined = await joinCallAndOpenCallScreen(intl, 'server1', 'channel-id');

            assert.equal(joined, true);
            expect(router.push).toHaveBeenCalledWith(expect.objectContaining({pathname: '/(authenticated)/call'}));

            // The cards that render a 'Joining...' state have to be let go of again.
            assert.equal(State.getGlobalCallsState().joiningChannelId, null);
        });

        it('should leave the call screen closed when the join never happened', async () => {
            // No current user means doJoinCall bails before connecting.
            require('@queries/servers/user').getCurrentUser.mockResolvedValue(undefined);

            const joined = await joinCallAndOpenCallScreen(intl, 'server1', 'channel-id');

            assert.equal(joined, false);
            expect(router.push).not.toHaveBeenCalled();
            assert.equal(State.getGlobalCallsState().joiningChannelId, null);
        });
    });
});

describe('switchToCallThread', () => {
    const serverUrl = 'switch-to-call-thread.test.com';
    const rootId = 'thread-1';

    beforeEach(async () => {
        jest.clearAllMocks();
        await DatabaseManager.init([serverUrl]);

        // Exercise the same-server branch, which is the path the call screen takes.
        jest.spyOn(DatabaseManager, 'getActiveServerUrl').mockResolvedValue(serverUrl);
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        EphemeralStore.setCurrentThreadId('');
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should mark the call thread as the one being viewed before navigating', async () => {
        // Websocket viewed_at handling, push notification suppression and cache cleanup all
        // read this. Without it they keep acting on the previously opened thread - MM-70539.
        EphemeralStore.setCurrentThreadId('previously-open-thread');

        await switchToCallThread(serverUrl, rootId, 'Call Thread');

        expect(dismissAllRoutesAndPopToScreen).toHaveBeenCalledWith(
            Screens.THREAD,
            expect.objectContaining({rootId}),
        );
        expect(EphemeralStore.getCurrentThreadId()).toBe(rootId);
    });
});
