// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {ServerErrors} from '@constants';
import {DmGmScope} from '@store/dm_gm_access_store';
import RenderPermissionsStore from '@store/render_permissions_store';
import {getIntlShape} from '@utils/general';

import {ReadDenial, expireChannelDecisionsOnDenial, getChannelPolicyDenial, getReadDenial, getWriteDeniedMessage, writeDenialMessage} from './channel_policy';

const serverUrl = 'channel-policy.test.com';
const channelId = 'channelid1';

const serverError = (serverErrorId: string) => Object.assign(new Error('denied'), {server_error_id: serverErrorId, status_code: 403});
const writeDenial = serverError(ServerErrors.CHANNEL_WRITE_ACCESS_DENIED);
const managementDenial = serverError(ServerErrors.CHANNEL_MANAGEMENT_ACCESS_DENIED);
const dmGmWriteDenial = serverError(ServerErrors.DM_GM_WRITE_ACCESS_DENIED);
const dmGmRecipientWriteDenial = serverError(ServerErrors.DM_GM_WRITE_ACCESS_RECIPIENT_DENIED);

const DM_GM_WRITE_DENIED_TEXT = 'You do not have permission to send direct or group messages.';
const DM_GM_RECIPIENT_WRITE_DENIED_TEXT = "You can't send messages to the people in this conversation.";

describe('channel_policy', () => {
    const intl = getIntlShape();

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('getChannelPolicyDenial', () => {
        it('should classify write and management denials, including one wrapped in details', () => {
            expect(getChannelPolicyDenial(writeDenial)).toBe('write');
            expect(getChannelPolicyDenial({details: managementDenial})).toBe('management');
        });

        it('should classify direct and group message write denials as write denials', () => {
            expect(getChannelPolicyDenial(dmGmWriteDenial)).toBe('write');
            expect(getChannelPolicyDenial(dmGmRecipientWriteDenial)).toBe('write');
        });

        it('should not classify other errors', () => {
            expect(getChannelPolicyDenial(serverError(ServerErrors.CHANNEL_ACCESS_DENIED))).toBeUndefined();
            expect(getChannelPolicyDenial(new Error('network'))).toBeUndefined();
        });
    });

    describe('getReadDenial', () => {
        it('should classify channel, direct and group message, and recipient read denials', () => {
            expect(getReadDenial(serverError(ServerErrors.CHANNEL_ACCESS_DENIED))).toBe(ReadDenial.Channel);
            expect(getReadDenial(serverError(ServerErrors.DM_GM_READ_ACCESS_DENIED))).toBe(ReadDenial.DmGm);
            expect(getReadDenial(serverError(ServerErrors.DM_GM_READ_ACCESS_RECIPIENT_DENIED))).toBe(ReadDenial.DmGmRecipient);
        });

        it('should not classify other errors', () => {
            expect(getReadDenial(writeDenial)).toBeUndefined();
            expect(getReadDenial(new Error('network'))).toBeUndefined();
        });
    });

    describe('expireChannelDecisionsOnDenial', () => {
        it('should expire the channel decisions on a policy denial', () => {
            const expireEntry = jest.spyOn(RenderPermissionsStore, 'expireEntry');

            expireChannelDecisionsOnDenial(serverUrl, channelId, managementDenial);
            expect(expireEntry).toHaveBeenCalledWith(serverUrl, channelId);
        });

        it('should leave the channel decisions alone on any other error', () => {
            const expireEntry = jest.spyOn(RenderPermissionsStore, 'expireEntry');

            expireChannelDecisionsOnDenial(serverUrl, channelId, new Error('network'));
            expect(expireEntry).not.toHaveBeenCalled();
        });
    });

    describe('writeDenialMessage', () => {
        it('should describe a write denial', () => {
            expect(writeDenialMessage(intl, writeDenial)).toBe('You do not have permission to post in this channel.');
        });

        it('should describe a direct and group message write denial of every conversation or of this one', () => {
            expect(writeDenialMessage(intl, dmGmWriteDenial)).toBe(DM_GM_WRITE_DENIED_TEXT);
            expect(writeDenialMessage(intl, dmGmRecipientWriteDenial)).toBe(DM_GM_RECIPIENT_WRITE_DENIED_TEXT);
        });

        it('should have no message for a management denial or any other error', () => {
            expect(writeDenialMessage(intl, managementDenial)).toBeUndefined();
            expect(writeDenialMessage(intl, new Error('network'))).toBeUndefined();
        });
    });

    describe('getWriteDeniedMessage', () => {
        it('should pick the channel, every conversation or this conversation copy', () => {
            expect(intl.formatMessage(getWriteDeniedMessage(false, DmGmScope.PerConversation))).toBe('You do not have permission to post in this channel.');
            expect(intl.formatMessage(getWriteDeniedMessage(true, DmGmScope.PerConversation))).toBe(DM_GM_RECIPIENT_WRITE_DENIED_TEXT);
            expect(intl.formatMessage(getWriteDeniedMessage(true, DmGmScope.Denied))).toBe(DM_GM_WRITE_DENIED_TEXT);
        });

        it('should keep to this conversation when no session answer says the denial covers them all', () => {
            expect(intl.formatMessage(getWriteDeniedMessage(true, undefined))).toBe("You can't send messages in this conversation.");
        });
    });
});
