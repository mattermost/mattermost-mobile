// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable max-lines */

import CallsNative from '@mattermost/calls-native';
import {Alert} from 'react-native';

import {fetchMyChannel} from '@actions/remote/channel';
import {forceLogoutIfNecessary} from '@actions/remote/session';
import {updateThreadFollowing} from '@actions/remote/thread';
import {fetchUsersByIds} from '@actions/remote/user';
import {
    endCallConfirmationAlert,
    expectPhoneCallOutcome,
    leaveAndJoinWithAlert,
    needsRecordingErrorAlert,
    needsRecordingWillBePostedAlert,
    showErrorAlertOnClose,
} from '@calls/alerts';
import {createCallAndAddToIds} from '@calls/convert_call';
import {
    endNativeCall,
    mirrorMuteToNativeCall,
    registerOutgoingNativeCall,
    reportNativeCallConnected,
} from '@calls/native_call';
import {
    cancelOutgoingCall,
    getCallsConfig,
    getCallsState,
    getChannelsWithCalls,
    getCurrentCall,
    isLiveKitCurrentCall,
    myselfLeftCall,
    newCurrentCall,
    setCurrentCallConnected,
    setCallForChannel,
    setCalls,
    setChannelEnabled,
    setConfig,
    setJoiningChannelId,
    setPluginEnabled,
    setScreenShareURL,
    startOutgoingCall,
} from '@calls/state';
import {type AudioDeviceType, type Call, type CallsConnection, type CallTarget, EndCallReturn} from '@calls/types/calls';
import {areGroupCallsAllowed, getCallsTransport} from '@calls/utils';
import {General, Screens} from '@constants';
import Calls from '@constants/calls';
import DatabaseManager from '@database/manager';
import NetworkManager from '@managers/network_manager';
import WebsocketManager from '@managers/websocket_manager';
import {getChannelById} from '@queries/servers/channel';
import {getPostById} from '@queries/servers/post';
import {getCurrentTeamId, getCurrentUserId, setCurrentTeamId} from '@queries/servers/system';
import {getThreadById} from '@queries/servers/thread';
import {getCurrentUser} from '@queries/servers/user';
import {navigateToRoot, dismissAllRoutesAndPopToScreen, navigateToScreen} from '@screens/navigation';
import EphemeralStore from '@store/ephemeral_store';
import {isDMChannel} from '@utils/channel';
import {getFullErrorMessage} from '@utils/errors';
import {logDebug} from '@utils/log';
import {isSystemAdmin} from '@utils/user';

import {newCallConnection} from '../connection';

import type {CallChannelState, EmojiData} from '@mattermost/calls/lib/types';
import type {IntlShape} from 'react-intl';

let connection: CallsConnection | null = null;
export const getConnectionForTesting = () => connection;

// On LiveKit the room owns the roster, and HTTP call state carries stale mute/hand and unconfirmed sessions.
const withRoomOwnedSessions = (serverUrl: string, channelId: string, call: Call): Call => {
    const currentCall = getCurrentCall();
    if (!currentCall || !isLiveKitCurrentCall(serverUrl, channelId)) {
        return call;
    }

    return {...call, sessions: currentCall.sessions};
};

export const loadConfig = async (serverUrl: string, force = false, groupLabel?: RequestGroupLabel) => {
    const now = Date.now();
    const config = getCallsConfig(serverUrl);

    if (!force) {
        const lastRetrievedAt = config.last_retrieved_at || 0;
        if ((now - lastRetrievedAt) < Calls.RefreshConfigMillis) {
            return {data: config};
        }
    }

    try {
        const client = NetworkManager.getClient(serverUrl);
        const configs = await Promise.all([client.getCallsConfig(groupLabel), client.getVersion(groupLabel)]);
        const version = configs[1].version ? configs[1] : config.version;
        const nextConfig = {...configs[0], version, last_retrieved_at: now};
        setConfig(serverUrl, nextConfig);
        return {data: nextConfig};
    } catch (error) {
        logDebug('error on loadConfig', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }
};

export const loadCalls = async (serverUrl: string, userId: string, groupLabel?: RequestGroupLabel) => {
    let resp: CallChannelState[] = [];
    try {
        const client = NetworkManager.getClient(serverUrl);
        resp = await client.getCalls(groupLabel) || [];
    } catch (error) {
        logDebug('error on loadCalls', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }

    const callsResults: Dictionary<Call> = {};
    const enabledChannels: Dictionary<boolean> = {};
    const ids = new Set<string>();

    for (const channel of resp) {
        if (channel.call) {
            callsResults[channel.channel_id] = withRoomOwnedSessions(serverUrl, channel.channel_id, createCallAndAddToIds(channel.channel_id, channel.call, ids));
        }

        if (typeof channel.enabled !== 'undefined') {
            enabledChannels[channel.channel_id] = channel.enabled;
        }
    }

    // Batch load user models async because we'll need them later
    if (ids.size > 0) {
        fetchUsersByIds(serverUrl, Array.from(ids), false, groupLabel);
    }

    setCalls(serverUrl, userId, callsResults, enabledChannels);

    return {data: {calls: callsResults, enabled: enabledChannels}};
};

export const loadCallForChannel = async (serverUrl: string, channelId: string) => {
    let resp: CallChannelState;
    try {
        const client = NetworkManager.getClient(serverUrl);
        resp = await client.getCallForChannel(channelId);
    } catch (error) {
        logDebug('error on loadCallForChannel', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }

    let call: Call | undefined;
    const ids = new Set<string>();
    if (resp.call) {
        call = createCallAndAddToIds(channelId, resp.call, ids);
    }

    // Batch load user models async because we'll need them later
    if (ids.size > 0) {
        fetchUsersByIds(serverUrl, Array.from(ids));
    }

    setCallForChannel(serverUrl, channelId, call && withRoomOwnedSessions(serverUrl, channelId, call), resp.enabled);

    return {data: {call, enabled: resp.enabled}};
};

export const loadConfigAndCalls = async (serverUrl: string, userId: string, groupLabel?: RequestGroupLabel) => {
    const res = await checkIsCallsPluginEnabled(serverUrl);
    if (res.data) {
        loadConfig(serverUrl, true, groupLabel);
        loadCalls(serverUrl, userId, groupLabel);
    }
};

export const checkIsCallsPluginEnabled = async (serverUrl: string) => {
    let data: ClientPluginManifest[] = [];
    let client;
    try {
        client = NetworkManager.getClient(serverUrl);
        data = await client.getPluginsManifests();
    } catch (error) {
        logDebug('error on checkIsCallsPluginEnabled', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }

    const pluginId = Calls.PluginIds.find((id) => data.some((m) => m.id === id));
    const enabled = Boolean(pluginId);
    if (pluginId) {
        client.callsPluginId = pluginId;
    }
    const curEnabled = getCallsConfig(serverUrl).pluginEnabled;
    if (enabled !== curEnabled) {
        setPluginEnabled(serverUrl, enabled);
    }

    return {data: enabled};
};

// Picks up a calls plugin being enabled, disabled or swapped for the other version at runtime.
export const handleCallsPluginsChanged = async (serverUrl: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        const prevEnabled = getCallsConfig(serverUrl).pluginEnabled;
        const prevPluginId = client.callsPluginId;

        const {data: enabled} = await checkIsCallsPluginEnabled(serverUrl);
        if (!enabled || (prevEnabled && client.callsPluginId === prevPluginId)) {
            return;
        }

        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const userId = await getCurrentUserId(database);
        loadConfig(serverUrl, true);
        loadCalls(serverUrl, userId);
    } catch (error) {
        logDebug('error on handleCallsPluginsChanged', getFullErrorMessage(error));
    }
};

export const enableChannelCalls = async (serverUrl: string, channelId: string, enable: boolean) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        const res = await client.enableChannelCalls(channelId, enable);
        if (res.enabled === enable) {
            setChannelEnabled(serverUrl, channelId, enable);
        }
        return {};
    } catch (error) {
        logDebug('error on enableChannelCalls', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }
};

export const joinCall = async (
    serverUrl: string,
    target: CallTarget,
    userId: string,
    hasMicPermission: boolean,
    intl: IntlShape,
    title?: string,
    rootId?: string,
    opts?: {startedByMe?: boolean; startUnmuted?: boolean},
): Promise<{ error?: unknown; data?: string }> => {
    // Edge case: calls was disabled when app loaded, and then enabled, but app hasn't
    // reconnected its websocket since then (i.e., hasn't called batchLoadCalls yet)
    const {data: enabled} = await checkIsCallsPluginEnabled(serverUrl);
    if (!enabled) {
        return {error: 'calls plugin not enabled'};
    }

    const {error: configError} = await loadConfig(serverUrl, true);
    if (configError) {
        return {error: configError};
    }

    const config = getCallsConfig(serverUrl);
    if (!config.version.version) {
        return {error: 'unable to determine calls plugin version'};
    }

    if (connection) {
        connection.disconnect();
        connection = null;
    }
    const transport = getCallsTransport(config);
    const phoneNumber = target.type === 'phone' ? target.phone.number : undefined;

    // A phone target only learns its channel (the Calls bot DM) from the server.
    let channelId = target.type === 'channel' ? target.channelID : '';
    let ownedNativeUUID: string | undefined;

    const onChannelResolved = async (resolvedChannelId: string) => {
        channelId = resolvedChannelId;

        // The call screen reads the channel from the database, and the server may have just created the DM.
        if (phoneNumber) {
            const database = DatabaseManager.serverDatabases[serverUrl]?.database;
            if (database && !await getChannelById(database, channelId)) {
                await fetchMyChannel(serverUrl, '', channelId);
            }
        }

        newCurrentCall(serverUrl, channelId, userId, transport, opts);

        // Register with the system call UI so the user gets lock-screen /
        // control-center controls if they background or lock mid-call. Skip
        // when a mapping already exists — that means we're inside the
        // inbound-push flow and the native layer already reported the call.
        ownedNativeUUID = await registerOutgoingNativeCall(serverUrl, channelId, rootId, phoneNumber);
    };

    // Held locally as well as on the module-level `connection`: waitForPeerConnection has its own
    // 5s timeout that a disconnect doesn't settle early, so a join we've already abandoned can
    // reject long after the user has started or answered a different call. The close callback and
    // the catch below must act on *this* connection, never on whatever is current by then.
    let conn: CallsConnection;
    try {
        conn = await newCallConnection(serverUrl, target, (err?: Error) => {
            // Tearing down the call state is only ours to do while we're still the current
            // connection: an abandoned join closing late would otherwise drop the user out of
            // the call they moved on to.
            if (connection === conn) {
                myselfLeftCall();
            }
            endNativeCall(serverUrl, channelId, err ? 'failed' : 'remoteEnded');
            if (err) {
                logDebug('calls: error on close', getFullErrorMessage(err));
                showErrorAlertOnClose(err, intl);
            }
        }, onChannelResolved, setScreenShareURL, hasMicPermission, intl, transport, title, rootId);
        connection = conn;
    } catch (error) {
        // An empty channel means a phone call that failed before its channel resolved: no call state or native call exists.
        if (channelId) {
            endNativeCall(serverUrl, channelId, 'failed');

            // Only drop the call state if it's still ours; the user may have joined another call meanwhile.
            if (getCurrentCall()?.channelId === channelId) {
                myselfLeftCall();
            }
        }
        await forceLogoutIfNecessary(serverUrl, error);
        return {error};
    }

    try {
        const sessionId = await conn.waitForPeerConnection();

        setCurrentCallConnected(channelId, sessionId);
        reportNativeCallConnected(ownedNativeUUID);

        const call = getCallsState(serverUrl).calls[channelId];
        if (target.type === 'phone') {
            expectPhoneCallOutcome(serverUrl, call?.id, intl);
        }

        // Follow the thread.
        const database = DatabaseManager.serverDatabases[serverUrl]?.database;
        if (!database) {
            return {data: channelId};
        }

        // If this was a call started by ourselves, then we should have subscribed in the start_call ws handler
        // (unless we received the start_call ws before the post/thread ws).
        // If this was us joining an existing call, follow the thread here.
        if (call && call.threadId) {
            const thread = await getThreadById(database, call.threadId);
            if (thread && !thread.isFollowing) {
                const channel = await getChannelById(database, channelId);
                updateThreadFollowing(serverUrl, channel?.teamId || '', call.threadId, true, false);
            }
        }

        return {data: channelId};
    } catch (e) {
        conn.disconnect();
        if (connection === conn) {
            connection = null;
        }
        return {error: `unable to connect to the voice call: ${e}`};
    }
};

// Opens call screen immediately; shows 'Connecting' until joined.
export const openOutgoingCallScreen = (serverUrl: string, channelId: string) => {
    startOutgoingCall(serverUrl, channelId);
    navigateToScreen(Screens.CALL);
};

export const joinCallAndOpenCallScreen = async (intl: IntlShape, serverUrl: string, channelId: string) => {
    setJoiningChannelId(channelId);
    try {
        const joined = await leaveAndJoinWithAlert(intl, serverUrl, channelId);
        if (joined) {
            navigateToScreen(Screens.CALL);
        }
        return joined;
    } finally {
        setJoiningChannelId(null);
    }
};

export const leaveCall = (err?: Error) => {
    if (connection) {
        connection.disconnect(err);
        connection = null;
    }
};

export const leaveCallConfirmation = async (
    intl: IntlShape,
    otherParticipants: boolean,
    isAdmin: boolean,
    isHost: boolean,
    serverUrl: string,
    channelId: string,
    leaveCb?: () => void) => {
    const database = DatabaseManager.serverDatabases[serverUrl]?.database;
    const channel = database ? await getChannelById(database, channelId) : undefined;
    const isNotDMChannel = Boolean(channel) && !isDMChannel(channel?.type);

    const showHostControls = isNotDMChannel && (isHost || isAdmin) && otherParticipants;
    if (!showHostControls) {
        leaveCall();
        leaveCb?.();
        return;
    }

    const ret = await endCallConfirmationAlert(intl) as EndCallReturn;
    switch (ret) {
        case EndCallReturn.Cancel:
            return;
        case EndCallReturn.LeaveCall:
            leaveCall();
            leaveCb?.();
            return;
        case EndCallReturn.EndCall:
            endCall(serverUrl, channelId);
            leaveCb?.();
    }
};

export const muteMyself = () => {
    if (connection) {
        connection.mute();
        mirrorMuteToNativeCall(true);
    }
};

// Skips mirrorMuteToNativeCall: CallKit already holds this state, and mirroring it makes iOS echo it back.
export const applyNativeCallMute = (muted: boolean) => {
    if (muted) {
        connection?.mute();
    } else {
        connection?.unmute();
    }
};

export const unmuteMyself = () => {
    if (!connection) {
        return;
    }

    connection.unmute();
    mirrorMuteToNativeCall(false);
};

export const initializeVoiceTrack = () => {
    if (connection) {
        connection.initializeVoiceTrack();
    }
};

export const raiseHand = () => {
    if (connection) {
        connection.raiseHand();
    }
};

export const unraiseHand = () => {
    if (connection) {
        connection.unraiseHand();
    }
};

export const sendReaction = (emoji: EmojiData) => {
    if (connection) {
        connection.sendReaction(emoji);
    }
};

export const setPreferredAudioRoute = async (audio: AudioDeviceType, fromUser = false) => {
    if (fromUser) {
        connection?.setUserSelectedAudioRoute(audio);
    }
    return CallsNative.setAudioRoute(audio);
};

export const canEndCall = async (serverUrl: string, channelId: string) => {
    const database = DatabaseManager.serverDatabases[serverUrl]?.database;
    if (!database) {
        return false;
    }

    const currentUser = await getCurrentUser(database);
    if (!currentUser) {
        return false;
    }

    const call = getCallsState(serverUrl).calls[channelId];
    if (!call) {
        return false;
    }

    return isSystemAdmin(currentUser.roles) || currentUser.id === call.hostId;
};

export const getEndCallMessage = async (serverUrl: string, channelId: string, currentUserId: string, intl: IntlShape) => {
    let msg = intl.formatMessage({
        id: 'mobile.calls_end_msg_channel_default',
        defaultMessage: 'Are you sure you want to end the call?',
    });

    const database = DatabaseManager.serverDatabases[serverUrl]?.database;
    if (!database) {
        return msg;
    }

    const channel = await getChannelById(database, channelId);
    if (!channel) {
        return msg;
    }

    const call = getCallsState(serverUrl).calls[channelId];
    if (!call) {
        return msg;
    }

    const numSessions = Object.keys(call.sessions).length;

    msg = intl.formatMessage({
        id: 'mobile.calls_end_msg_channel',
        defaultMessage: 'Are you sure you want to end a call with {numParticipants} participants in {displayName}?',
    }, {numParticipants: numSessions, displayName: channel.displayName});

    if (channel.type === General.DM_CHANNEL) {
        msg = intl.formatMessage({
            id: 'mobile.calls_end_msg_dm',
            defaultMessage: 'Are you sure you want to end the call with {displayName}?',
        }, {displayName: channel.displayName});
    }

    return msg;
};

export const endCall = async (serverUrl: string, channelId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        const data = await client.endCall(channelId);
        return data;
    } catch (error) {
        logDebug('error on endCall', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        throw error;
    }
};

export const startCallRecording = async (serverUrl: string, callId: string) => {
    needsRecordingErrorAlert();
    try {
        const client = NetworkManager.getClient(serverUrl);
        const data = await client.startCallRecording(callId);
        return data;
    } catch (error) {
        logDebug('error on startCallRecording', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const stopCallRecording = async (serverUrl: string, callId: string) => {
    needsRecordingWillBePostedAlert();
    needsRecordingErrorAlert();

    try {
        const client = NetworkManager.getClient(serverUrl);
        const data = await client.stopCallRecording(callId);
        return data;
    } catch (error) {
        logDebug('error on stopCallRecording', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const dismissIncomingCall = async (serverUrl: string, channelId: string) => {
    if (!getCallsConfig(serverUrl).EnableRinging) {
        return {};
    }

    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.dismissCall(channelId);
    } catch (error) {
        logDebug('error on dismissIncomingCall', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

// handleCallsSlashCommand will return true if the slash command was handled
export const handleCallsSlashCommand = async (value: string, serverUrl: string, channelId: string, channelType: string, rootId: string, currentUserId: string, intl: IntlShape):
    Promise<{ handled?: boolean; error?: string }> => {
    const tokens = value.split(' ');
    if (tokens.length < 2 || tokens[0] !== '/call') {
        return {handled: false};
    }

    switch (tokens[1]) {
        case 'end':
            await handleEndCall(serverUrl, channelId, currentUserId, intl);
            return {handled: true};
        case 'start': {
            if (!areGroupCallsAllowed(getCallsConfig(serverUrl)) && channelType !== General.DM_CHANNEL) {
                return {
                    error: intl.formatMessage({
                        id: 'mobile.calls_group_calls_not_available',
                        defaultMessage: 'Calls are only available in DM channels.',
                    }),
                };
            }

            if (getChannelsWithCalls(serverUrl)[channelId]) {
                return {
                    error: intl.formatMessage({
                        id: 'mobile.calls_start_call_exists',
                        defaultMessage: 'A call is already ongoing in the channel.',
                    }),
                };
            }
            const title = tokens.length > 2 ? tokens.slice(2).join(' ') : undefined;

            const openImmediatelyForDM = channelType === General.DM_CHANNEL && !getCurrentCall();
            if (openImmediatelyForDM) {
                openOutgoingCallScreen(serverUrl, channelId);
            }

            const started = await leaveAndJoinWithAlert(intl, serverUrl, channelId, title, rootId);
            if (openImmediatelyForDM && !started) {
                await cancelOutgoingCall(serverUrl, channelId);
            }

            return {handled: true};
        }
        case 'join': {
            if (!areGroupCallsAllowed(getCallsConfig(serverUrl)) && channelType !== General.DM_CHANNEL) {
                return {
                    error: intl.formatMessage({
                        id: 'mobile.calls_group_calls_not_available',
                        defaultMessage: 'Calls are only available in DM channels.',
                    }),
                };
            }

            const title = tokens.length > 2 ? tokens.slice(2).join(' ') : undefined;
            await leaveAndJoinWithAlert(intl, serverUrl, channelId, title, rootId);
            return {handled: true};
        }
        case 'leave':
            if (getCurrentCall()?.channelId === channelId) {
                leaveCall();
                return {handled: true};
            }
            return {
                error: intl.formatMessage({
                    id: 'mobile.calls_not_connected',
                    defaultMessage: 'You\'re not connected to a call in the current channel.',
                }),
            };
        case 'recording': {
            if (tokens.length < 3) {
                return {handled: false};
            }

            const action = tokens[2];
            const currentCall = getCurrentCall();
            const recording = currentCall?.recState;
            const isHost = currentCall?.hostId === currentUserId;

            if (currentCall?.channelId !== channelId) {
                return {
                    error: intl.formatMessage({
                        id: 'mobile.calls_not_connected',
                        defaultMessage: 'You\'re not connected to a call in the current channel.',
                    }),
                };
            }

            if (action === 'start') {
                if (recording && recording.start_at > recording.end_at) {
                    return {
                        error: intl.formatMessage({
                            id: 'mobile.calls_recording_start_in_progress',
                            defaultMessage: 'A recording is already in progress.',
                        }),
                    };
                }

                if (!isHost) {
                    return {
                        error: intl.formatMessage({
                            id: 'mobile.calls_recording_start_no_permissions',
                            defaultMessage: 'You don\'t have permissions to start a recording. Please ask the call host to start a recording.',
                        }),
                    };
                }

                await startCallRecording(currentCall.serverUrl, currentCall.channelId);

                return {handled: true};
            }

            if (action === 'stop') {
                if (!recording || recording.end_at > recording.start_at) {
                    return {
                        error: intl.formatMessage({
                            id: 'mobile.calls_recording_stop_none_in_progress',
                            defaultMessage: 'No recording is in progress.',
                        }),
                    };
                }

                if (!isHost) {
                    return {
                        error: intl.formatMessage({
                            id: 'mobile.calls_recording_stop_no_permissions',
                            defaultMessage: 'You don\'t have permissions to stop the recording. Please ask the call host to stop the recording.',
                        }),
                    };
                }

                await stopCallRecording(currentCall.serverUrl, currentCall.channelId);

                return {handled: true};
            }
        }
    }

    return {handled: false};
};

const handleEndCall = async (serverUrl: string, channelId: string, currentUserId: string, intl: IntlShape) => {
    const hasPermissions = await canEndCall(serverUrl, channelId);

    if (!hasPermissions) {
        Alert.alert(
            intl.formatMessage({
                id: 'mobile.calls_end_permission_title',
                defaultMessage: 'Error',
            }),
            intl.formatMessage({
                id: 'mobile.calls_end_permission_msg',
                defaultMessage: 'You don\'t have permission to end the call. Please ask the call host to end the call.',
            }));
        return;
    }

    const message = await getEndCallMessage(serverUrl, channelId, currentUserId, intl);
    const title = intl.formatMessage({id: 'mobile.calls_end_call_title', defaultMessage: 'End call'});

    Alert.alert(
        title,
        message,
        [
            {
                text: intl.formatMessage({id: 'mobile.post.cancel', defaultMessage: 'Cancel'}),
            },
            {
                text: title,
                onPress: async () => {
                    try {
                        await endCall(serverUrl, channelId);
                    } catch (e) {
                        const err = getFullErrorMessage(e);
                        Alert.alert('Error', `Error: ${err}`);
                    }
                },
                style: 'cancel',
            },
        ],
    );
};

export const hostMake = async (serverUrl: string, callId: string, newHostId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.hostMake(callId, newHostId);
    } catch (error) {
        logDebug('error on hostMake', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const hostMuteSession = async (serverUrl: string, callId: string, sessionId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.hostMute(callId, sessionId);
    } catch (error) {
        logDebug('error on hostMute', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const hostMuteOthers = async (serverUrl: string, callId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.hostMuteOthers(callId);
    } catch (error) {
        logDebug('error on hostMuteOthers', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const hostStopScreenshare = async (serverUrl: string, callId: string, sessionId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.hostScreenOff(callId, sessionId);
    } catch (error) {
        logDebug('error on hostStopScreenshare', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const hostLowerHand = async (serverUrl: string, callId: string, sessionId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.hostLowerHand(callId, sessionId);
    } catch (error) {
        logDebug('error on hostLowerHand', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const hostRemove = async (serverUrl: string, callId: string, sessionId: string) => {
    try {
        const client = NetworkManager.getClient(serverUrl);
        return await client.hostRemove(callId, sessionId);
    } catch (error) {
        logDebug('error on hostRemove', getFullErrorMessage(error));
        await forceLogoutIfNecessary(serverUrl, error);
        return error;
    }
};

export const switchToCallThread = async (serverUrl: string, rootId: string, title: string) => {
    try {
        const activeUrl = await DatabaseManager.getActiveServerUrl();
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const post = await getPostById(database, rootId);
        const channel = await getChannelById(database, post?.channelId || '');
        const currentTeamId = await getCurrentTeamId(database);

        if (channel?.teamId && currentTeamId !== channel.teamId) {
            await setCurrentTeamId(operator, channel.teamId);
        }

        // Set the currently viewed thread id to the call's thread root id.
        EphemeralStore.setCurrentThreadId(rootId);

        if (activeUrl === serverUrl) {
            await dismissAllRoutesAndPopToScreen(Screens.THREAD, {rootId, title, channelName: channel?.displayName || ''});
            return;
        }

        // TODO: this is a temporary solution until we have a proper cross-team thread view.
        //  https://mattermost.atlassian.net/browse/MM-45752
        await navigateToRoot();
        await DatabaseManager.setActiveServerDatabase(serverUrl);
        WebsocketManager.initializeClient(serverUrl, 'Server Switch');
        navigateToScreen(Screens.THREAD, {rootId, title, channelName: channel?.displayName || ''});
    } catch (error) {
        logDebug('error on switchToCallThread', getFullErrorMessage(error));
    }
};
