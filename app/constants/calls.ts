// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {toMilliseconds} from '@utils/datetime';

const RefreshConfigMillis = toMilliseconds({minutes: 20});

const RequiredServer = {
    FULL_VERSION: '6.3.0',
    MAJOR_VERSION: 6,
    MIN_VERSION: 3,
    PATCH_VERSION: 0,
};

const HostControlsCallsVersion = {
    FULL_VERSION: '0.27.0',
    MAJOR_VERSION: 0,
    MIN_VERSION: 27,
    PATCH_VERSION: 0,
};

// The calls plugin version that replaced the rtcd media transport with LiveKit.
const LiveKitCallsVersion = {
    FULL_VERSION: '2.0.0',
    MAJOR_VERSION: 2,
    MIN_VERSION: 0,
    PATCH_VERSION: 0,
};

const PluginId = 'com.mattermost.calls';
const PluginIdV2 = 'com.mattermost.calls_v2';

// In order of preference when a server reports more than one as enabled.
const PluginIds = [PluginIdV2, PluginId];

const REACTION_TIMEOUT = 10000;
const REACTION_LIMIT = 20;
const REACTION_MIN_INTERVAL_MS = 200;
const CALL_QUALITY_RESET_MS = toMilliseconds({minutes: 1});
const CAPTION_TIMEOUT = 5000;
const RING_LENGTH = 30000;

// How long the caller hears the outbound ringback tone before it auto-stops.
// The same window the callee's phone rings for, so both ends give up together.
const RINGBACK_TONE_TIMEOUT = RING_LENGTH;

// Matches the server's sipNoAnswerTimeout: a phone keeps ringing that long.
const PHONE_RINGBACK_TONE_TIMEOUT = toMilliseconds({seconds: 60});

export enum Ringtone {
    Calm = 'Calm',
    Dynamic = 'Dynamic',
    Urgent = 'Urgent',
    Cheerful = 'Cheerful',
}

const RINGTONE_DEFAULT = Ringtone.Calm;

export enum MessageBarType {
    Microphone,
    CallQuality,
}

// The JobTypes from calls plugin's server/public/job.go
const JOB_TYPE_RECORDING = 'recording';
const JOB_TYPE_TRANSCRIBING = 'transcribing';
const JOB_TYPE_CAPTIONING = 'captioning';

export default {
    RefreshConfigMillis,
    RequiredServer,
    HostControlsCallsVersion,
    LiveKitCallsVersion,
    PluginId,
    PluginIdV2,
    PluginIds,
    REACTION_TIMEOUT,
    REACTION_LIMIT,
    REACTION_MIN_INTERVAL_MS,
    MessageBarType,
    CALL_QUALITY_RESET_MS,
    CAPTION_TIMEOUT,
    JOB_TYPE_RECORDING,
    JOB_TYPE_TRANSCRIBING,
    JOB_TYPE_CAPTIONING,
    RING_LENGTH,
    RINGBACK_TONE_TIMEOUT,
    PHONE_RINGBACK_TONE_TIMEOUT,
    RINGTONE_DEFAULT,
};
