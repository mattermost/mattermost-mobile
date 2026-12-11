// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {defineMessages, type IntlShape, type MessageDescriptor} from 'react-intl';
import {Alert} from 'react-native';

import {ServerErrors} from '@constants';
import DmGmAccessStore from '@store/dm_gm_access_store';
import {getServerError} from '@utils/errors';

// Why the user can't start a direct or group message: reading them is denied in every conversation,
// starting one is denied everywhere, or a rule about the people picked refuses it.
export const StartDenial = {
    ReadEverywhere: 'read_everywhere',
    Everywhere: 'everywhere',
    Recipient: 'recipient',
} as const;
// eslint-disable-next-line @typescript-eslint/no-redeclare -- TypeScript supports same-name type/value pairs as enum alternative
export type StartDenial = typeof StartDenial[keyof typeof StartDenial];

// The answer about starting a conversation with particular people. Unknown when the server could not
// say: the start is then left to the server.
export const DmGmStartDecision = {
    Allowed: 'allowed',
    Denied: 'denied',
    DeniedForUsers: 'denied_for_users',
    Unknown: 'unknown',
} as const;
// eslint-disable-next-line @typescript-eslint/no-redeclare -- TypeScript supports same-name type/value pairs as enum alternative
export type DmGmStartDecision = typeof DmGmStartDecision[keyof typeof DmGmStartDecision];

export const startDeniedMessages = defineMessages({
    title: {
        id: 'mobile.direct_channels.start_denied_title',
        defaultMessage: "Can't start conversation",
    },
    everywhere: {
        id: 'mobile.direct_channels.start_denied_everywhere',
        defaultMessage: "You can't start new direct or group messages.",
    },
    person: {
        id: 'mobile.direct_channels.start_denied',
        defaultMessage: "You can't start a conversation with this person.",
    },
    people: {
        id: 'mobile.direct_channels.start_denied_for_users',
        defaultMessage: "You can't start a conversation with these people.",
    },
    profile: {
        id: 'mobile.user_profile.start_denied',
        defaultMessage: "You can't start new direct messages",
    },
});

/**
 * Whether a conversation not stored yet may be started, from the start decision for the people and
 * whether reading is denied everywhere. The server doesn't require Read to start one, but a conversation
 * the user can't read would only vanish, so both must allow it.
 */
export function toStartDenial(decision: DmGmStartDecision, readDeniedEverywhere: boolean): StartDenial | undefined {
    if (readDeniedEverywhere) {
        return StartDenial.ReadEverywhere;
    }
    switch (decision) {
        case DmGmStartDecision.Denied:
            return StartDenial.Everywhere;
        case DmGmStartDecision.DeniedForUsers:
            return StartDenial.Recipient;
        default:
            return undefined;
    }
}

/**
 * The denial a failed request to open or start a direct or group message carries, if any.
 */
export function getStartDenialFromError(error: unknown): StartDenial | undefined {
    switch (getServerError(error)) {
        case ServerErrors.DM_GM_START_DENIED:
            return StartDenial.Everywhere;
        case ServerErrors.DM_GM_READ_ACCESS_DENIED:
            return StartDenial.ReadEverywhere;
        case ServerErrors.DM_GM_START_RECIPIENT_DENIED:
        case ServerErrors.DM_GM_READ_ACCESS_RECIPIENT_DENIED:
            return StartDenial.Recipient;
        default:
            return undefined;
    }
}

/**
 * The message for a denial: about the people picked when a rule about them refused it, about every
 * conversation otherwise.
 */
export function getStartDenialMessage(denial: StartDenial, peopleCount: number): MessageDescriptor {
    if (denial === StartDenial.Recipient) {
        return peopleCount > 1 ? startDeniedMessages.people : startDeniedMessages.person;
    }
    return startDeniedMessages.everywhere;
}

/**
 * The message shown under the people picked when a conversation with them can't be started.
 */
export function getStartDeniedSelectionMessage(peopleCount: number): MessageDescriptor {
    return peopleCount > 1 ? startDeniedMessages.people : startDeniedMessages.person;
}

export function alertStartDenial(intl: IntlShape, denial: StartDenial, peopleCount: number) {
    Alert.alert(intl.formatMessage(startDeniedMessages.title), intl.formatMessage(getStartDenialMessage(denial, peopleCount)));
}

/**
 * The denial a failed open or start carries, if any. The server refused what the stored decisions
 * allowed, so they are marked due for revalidation.
 */
export function getDmGmCreateDenial(serverUrl: string, error: unknown): StartDenial | undefined {
    const denial = getStartDenialFromError(error);
    if (denial) {
        DmGmAccessStore.expireServer(serverUrl);
    }
    return denial;
}

/**
 * Alerts the policy that refused opening or starting a direct or group message, if one did. Returns
 * whether it alerted, so the caller can fall back to its own message.
 */
export function alertDmGmCreateDenial(serverUrl: string, intl: IntlShape, error: unknown, peopleCount: number) {
    const denial = getDmGmCreateDenial(serverUrl, error);
    if (denial) {
        alertStartDenial(intl, denial, peopleCount);
    }
    return Boolean(denial);
}
