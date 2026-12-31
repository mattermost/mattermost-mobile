// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {defineMessage, defineMessages, type IntlShape, type MessageDescriptor} from 'react-intl';

import {ServerErrors} from '@constants';
import {DmGmScope} from '@store/dm_gm_access_store';
import RenderPermissionsStore from '@store/render_permissions_store';
import {getServerError} from '@utils/errors';

export type ChannelPolicyDenial = 'write' | 'management';

// Who a read denial is about: a channel, every direct and group message, or one conversation because of
// the people in it.
export const ReadDenial = {
    Channel: 'channel',
    DmGm: 'dm_gm',
    DmGmRecipient: 'dm_gm_recipient',
} as const;
// eslint-disable-next-line @typescript-eslint/no-redeclare -- TypeScript supports same-name type/value pairs as enum alternative
export type ReadDenial = typeof ReadDenial[keyof typeof ReadDenial];

const writeDeniedMessage = defineMessage({
    id: 'mobile.create_post.write_access_denied',
    defaultMessage: 'You do not have permission to post in this channel.',
});

const dmGmWriteDeniedMessages = defineMessages({
    everywhere: {
        id: 'mobile.create_post.dm_gm_write_access_denied',
        defaultMessage: 'You do not have permission to send direct or group messages.',
    },
    recipient: {
        id: 'mobile.create_post.dm_gm_write_access_recipient_denied',
        defaultMessage: "You can't send messages to the people in this conversation.",
    },
    conversation: {
        id: 'mobile.create_post.dm_gm_write_access_conversation_denied',
        defaultMessage: "You can't send messages in this conversation.",
    },
});

/**
 * Why writing is denied, for the read-only notice: in a channel, in every direct and group message, or
 * in this conversation because of the people in it (the session answer depends on them). Without a
 * session answer that says which, the notice is about this conversation alone.
 */
export function getWriteDeniedMessage(isDmGm: boolean, writeScope?: DmGmScope): MessageDescriptor {
    if (!isDmGm) {
        return writeDeniedMessage;
    }
    switch (writeScope) {
        case DmGmScope.Denied:
            return dmGmWriteDeniedMessages.everywhere;
        case DmGmScope.PerConversation:
            return dmGmWriteDeniedMessages.recipient;
        default:
            return dmGmWriteDeniedMessages.conversation;
    }
}

/**
 * The channel access policy the server refused a request under, if any.
 */
export function getChannelPolicyDenial(error: unknown): ChannelPolicyDenial | undefined {
    switch (getServerError(error)) {
        case ServerErrors.CHANNEL_WRITE_ACCESS_DENIED:
        case ServerErrors.DM_GM_WRITE_ACCESS_DENIED:
        case ServerErrors.DM_GM_WRITE_ACCESS_RECIPIENT_DENIED:
            return 'write';
        case ServerErrors.CHANNEL_MANAGEMENT_ACCESS_DENIED:
            return 'management';
        default:
            return undefined;
    }
}

/**
 * The read access policy the server refused a request under, if any.
 */
export function getReadDenial(error: unknown): ReadDenial | undefined {
    switch (getServerError(error)) {
        case ServerErrors.CHANNEL_ACCESS_DENIED:
            return ReadDenial.Channel;
        case ServerErrors.DM_GM_READ_ACCESS_DENIED:
            return ReadDenial.DmGm;
        case ServerErrors.DM_GM_READ_ACCESS_RECIPIENT_DENIED:
            return ReadDenial.DmGmRecipient;
        default:
            return undefined;
    }
}

/**
 * A policy refusal means the control was rendered from a decision that was still loading or went
 * stale, so the channel's decisions are marked due for revalidation.
 */
export function expireChannelDecisionsOnDenial(serverUrl: string, channelId: string, error: unknown) {
    if (getChannelPolicyDenial(error)) {
        RenderPermissionsStore.expireEntry(serverUrl, channelId);
    }
}

/**
 * The message for a write a channel policy refused. Management refusals have none: the alerts for those
 * actions already show the server's own message.
 */
export function writeDenialMessage(intl: IntlShape, error: unknown): string | undefined {
    switch (getServerError(error)) {
        case ServerErrors.CHANNEL_WRITE_ACCESS_DENIED:
            return intl.formatMessage(writeDeniedMessage);
        case ServerErrors.DM_GM_WRITE_ACCESS_DENIED:
            return intl.formatMessage(dmGmWriteDeniedMessages.everywhere);
        case ServerErrors.DM_GM_WRITE_ACCESS_RECIPIENT_DENIED:
            return intl.formatMessage(dmGmWriteDeniedMessages.recipient);
        default:
            return undefined;
    }
}
