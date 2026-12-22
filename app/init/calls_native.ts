// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import CallsNative, {
    type CallActionPayload,
    type CallMutePayload,
    type IncomingCallPayload,
    type VoIPTokenUpdated,
} from '@mattermost/calls-native';
import {defineMessages} from 'react-intl';
import {Platform, type EmitterSubscription} from 'react-native';

defineMessages({
    incomingCallPlaceholder: {
        id: 'mobile.ios.calls.incoming_call_placeholder',
        defaultMessage: '{applicationName} call',
    },
});

import {storeVoIPDeviceToken} from '@actions/app/global';
import {
    applyNativeCallMute,
    checkIsCallsPluginEnabled,
    dismissIncomingCall,
    hasMicrophonePermission,
    joinCall,
    leaveCall,
    loadCallForChannel,
    unmuteMyself,
} from '@calls/actions';
import {hasBluetoothPermission} from '@calls/actions/permissions';
import {
    clearNativeCallMapping,
    getNativeCallMapping,
    type NativeCallMapping,
    setNativeCallMapping,
} from '@calls/native_call';
import {
    getCurrentCall,
    getCallsState,
    setMicPermissionsGranted,
} from '@calls/state';
import {Device} from '@constants';
import DatabaseManager from '@database/manager';
import WebsocketManager from '@managers/websocket_manager';
import {getServerByIdentifier} from '@queries/app/servers';
import {getCurrentUser} from '@queries/servers/user';
import {getIntlShape, isBetaApp} from '@utils/general';
import {logDebug, logError, logInfo} from '@utils/log';

class CallsNativeSingleton {
    subscriptions?: EmitterSubscription[];

    init() {
        if (Platform.OS !== 'ios') {
            // The Android side of @mattermost/calls-native is a no-op
            // stub for Phase 1.
            return;
        }

        this.subscriptions?.forEach((s) => s.remove());
        this.subscriptions = [
            CallsNative.onVoIPTokenUpdated(this.onVoIPTokenUpdated),
            CallsNative.onIncomingCall(this.onIncomingCall),
            CallsNative.onCallAnswered(this.onCallAnswered),
            CallsNative.onCallDeclined(this.onCallDeclined),
            CallsNative.onCallEnded(this.onCallEnded),
            CallsNative.onMuteChanged(this.onMuteChanged),
        ];
    }

    cleanup() {
        this.subscriptions?.forEach((s) => s.remove());
        this.subscriptions = [];
    }

    private onVoIPTokenUpdated = async (event: VoIPTokenUpdated) => {
        const {token} = event;
        if (!token) {
            // Token invalidation: clear the stored value so the next
            // setExtraSessionProps call doesn't attach a stale token.
            await storeVoIPDeviceToken('');
            return;
        }

        let prefix = Device.PUSH_NOTIFY_APPLE_REACT_NATIVE;
        if (isBetaApp) {
            prefix = `${prefix}beta`;
        }
        const prefixed = `${prefix}-v2:${token}`;
        await storeVoIPDeviceToken(prefixed);
        logInfo('VoIP device token stored');
    };

    private onIncomingCall = async (payload: IncomingCallPayload) => {
        const {uuid, serverId, channelId, postId, threadId} = payload;

        if (!serverId) {
            logDebug('onIncomingCall received without serverId; ignoring', uuid);
            return;
        }
        if (!channelId) {
            logDebug('onIncomingCall received without channelId; ignoring', uuid);
            return;
        }

        const server = await getServerByIdentifier(serverId);
        if (!server?.url) {
            logDebug('onIncomingCall could not resolve serverId to a known server', serverId);

            // Tell native to clear the Native UI so the user isn't stuck.
            CallsNative.reportEnded(uuid, 'failed');
            return;
        }

        setNativeCallMapping(uuid, {
            serverUrl: server.url,
            channelId,
            postId,
            threadId,
            callId: getCallsState(server.url).calls[channelId]?.id ?? '',
        });

        // Open WS to the call's server so user_dismissed_notification /
        // call_end / answered_elsewhere events arrive live while CallKit is
        // ringing. Fire-and-forget: idempotent if already connected, and we
        // don't want to delay the handler on a slow first-connect sync.
        WebsocketManager.initializeClient(server.url);
    };

    private onCallAnswered = async (event: CallActionPayload) => {
        const {uuid} = event;
        const mapping = getNativeCallMapping(uuid);
        if (!mapping) {
            // No mapping means we can't route the answer anywhere; tell
            // Native to close the UI so the user isn't stuck in
            // "Connecting…" forever.
            CallsNative.reportEnded(uuid, 'failed');
            return;
        }

        const {serverUrl, channelId, postId, threadId} = mapping;

        try {
            const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
            const user = await getCurrentUser(database);
            if (!user) {
                logError('onCallAnswered: no current user for server', serverUrl);
                CallsNative.reportEnded(uuid, 'failed');
                clearNativeCallMapping(uuid);
                return;
            }

            // If the user was in another call, leave it without prompting —
            // they already chose to answer via the Native overlay.
            const currentCall = getCurrentCall();
            if (currentCall && (currentCall.serverUrl !== serverUrl || currentCall.channelId !== channelId)) {
                leaveCall();
            }

            await hasBluetoothPermission();
            const hasMic = await hasMicrophonePermission();
            setMicPermissionsGranted(hasMic);

            // The caller may have hung up while the user was answering. Joining an
            // empty channel would start a new call owned by us instead.
            if (!await this.isAnsweredCallOngoing(uuid, mapping)) {
                logDebug('onCallAnswered: answered call is no longer ongoing', uuid);
                CallsNative.reportEnded(uuid, 'remoteEnded');
                clearNativeCallMapping(uuid);
                return;
            }

            const intl = getIntlShape(user.locale);
            const target = {type: 'channel' as const, channelID: channelId, expectedPostID: postId};
            const res = await joinCall(serverUrl, target, user.id, hasMic, intl, undefined, threadId);
            if (res.error) {
                logError('onCallAnswered: joinCall failed', res.error);
                CallsNative.reportEnded(uuid, 'failed');
                clearNativeCallMapping(uuid);
                return;
            }

            // call_end arrived while joining and already ended the native call.
            if (!getNativeCallMapping(uuid)) {
                logDebug('onCallAnswered: native call ended while joining', uuid);
                return;
            }

            // Native is showing "Connecting…"; flip to "Connected" so the
            // timer starts. joinCall awaits waitForPeerConnection before
            // returning, so we know RTC is up at this point.
            CallsNative.reportConnected(uuid);

            // Ring notifications only fire for DM/GM, so an answered native
            // call is always DM/GM — match the in-app DM/GM join behavior
            // and unmute. unmuteMyself mirrors the state to the native UI.
            unmuteMyself();
        } catch (error) {
            logError('onCallAnswered failed', error);
            CallsNative.reportEnded(uuid, 'failed');
            clearNativeCallMapping(uuid);
        }
    };

    // Keyed on the call's post rather than mapping.callId: on a cold start callId stays
    // empty until call_started backfills it, and the calls state may not be loaded yet.
    private isAnsweredCallOngoing = async (uuid: string, {serverUrl, channelId, postId}: NativeCallMapping) => {
        // Resolves which Calls plugin the server runs, which a cold start may not have done yet.
        const plugin = await checkIsCallsPluginEnabled(serverUrl);
        if (plugin.error) {
            throw plugin.error;
        }

        const res = await loadCallForChannel(serverUrl, channelId);
        if (res.error) {
            throw res.error;
        }

        return Boolean(getNativeCallMapping(uuid) && res.data?.call) && res.data?.postId === postId;
    };

    private onCallDeclined = async (event: CallActionPayload) => {
        const {uuid} = event;
        const mapping = getNativeCallMapping(uuid);
        clearNativeCallMapping(uuid);
        if (!mapping) {
            return;
        }
        await dismissIncomingCall(mapping.serverUrl, mapping.channelId);
    };

    private onCallEnded = (event: CallActionPayload) => {
        const {uuid} = event;
        const mapping = getNativeCallMapping(uuid);
        clearNativeCallMapping(uuid);
        if (!mapping) {
            return;
        }

        // If we're still in the call (the user ended via the Native
        // overlay rather than the in-app UI), tear down the RTC connection.
        const currentCall = getCurrentCall();
        if (currentCall && currentCall.serverUrl === mapping.serverUrl && currentCall.channelId === mapping.channelId) {
            leaveCall();
        }
    };

    private onMuteChanged = (event: CallMutePayload) => {
        const {uuid, muted} = event;
        const mapping = getNativeCallMapping(uuid);
        if (!mapping) {
            return;
        }
        const currentCall = getCurrentCall();
        if (!currentCall || currentCall.serverUrl !== mapping.serverUrl || currentCall.channelId !== mapping.channelId) {
            return;
        }
        applyNativeCallMute(muted);
    };
}

const CallsNativeInit = new CallsNativeSingleton();
export default CallsNativeInit;
