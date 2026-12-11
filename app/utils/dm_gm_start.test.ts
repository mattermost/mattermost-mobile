// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Alert} from 'react-native';

import {ServerErrors} from '@constants';
import DmGmAccessStore from '@store/dm_gm_access_store';
import {getIntlShape} from '@utils/general';

import {
    alertDmGmCreateDenial,
    DmGmStartDecision,
    getStartDenialFromError,
    getStartDenialMessage,
    getStartDeniedSelectionMessage,
    startDeniedMessages,
    StartDenial,
    toStartDenial,
} from './dm_gm_start';

const serverUrl = 'https://server.test';
const serverError = (serverErrorId: string) => ({server_error_id: serverErrorId, status_code: 403});

describe('toStartDenial', () => {
    it.each([
        ['reading is denied everywhere', DmGmStartDecision.Allowed, true, StartDenial.ReadEverywhere],
        ['starting is denied everywhere', DmGmStartDecision.Denied, false, StartDenial.Everywhere],
        ['a rule about the people refuses it', DmGmStartDecision.DeniedForUsers, false, StartDenial.Recipient],
        ['starting is allowed', DmGmStartDecision.Allowed, false, undefined],
        ['the server could not say', DmGmStartDecision.Unknown, false, undefined],
    ])('should map the case where %s', (_, decision, readDeniedEverywhere, expected) => {
        expect(toStartDenial(decision, readDeniedEverywhere)).toBe(expected);
    });
});

describe('getStartDenialFromError', () => {
    it.each([
        [ServerErrors.DM_GM_START_DENIED, StartDenial.Everywhere],
        [ServerErrors.DM_GM_START_RECIPIENT_DENIED, StartDenial.Recipient],
        [ServerErrors.DM_GM_READ_ACCESS_DENIED, StartDenial.ReadEverywhere],
        [ServerErrors.DM_GM_READ_ACCESS_RECIPIENT_DENIED, StartDenial.Recipient],
        [ServerErrors.CHANNEL_ACCESS_DENIED, undefined],
    ])('should map %s', (id, expected) => {
        expect(getStartDenialFromError(serverError(id))).toBe(expected);
    });
});

describe('start denial messages', () => {
    it('should name the people picked only for a rule about them', () => {
        expect(getStartDenialMessage(StartDenial.Recipient, 1)).toBe(startDeniedMessages.person);
        expect(getStartDenialMessage(StartDenial.Recipient, 3)).toBe(startDeniedMessages.people);
        expect(getStartDenialMessage(StartDenial.Everywhere, 3)).toBe(startDeniedMessages.everywhere);
        expect(getStartDenialMessage(StartDenial.ReadEverywhere, 1)).toBe(startDeniedMessages.everywhere);
    });

    it('should word the message under a selection by how many people are picked', () => {
        expect(getStartDeniedSelectionMessage(1)).toBe(startDeniedMessages.person);
        expect(getStartDeniedSelectionMessage(2)).toBe(startDeniedMessages.people);
    });
});

describe('alertDmGmCreateDenial', () => {
    const intl = getIntlShape('en');

    beforeEach(() => {
        jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        jest.spyOn(DmGmAccessStore, 'expireServer');
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should alert the policy refusal and mark the stored decisions due for revalidation', () => {
        const handled = alertDmGmCreateDenial(serverUrl, intl, serverError(ServerErrors.DM_GM_START_RECIPIENT_DENIED), 2);

        expect(handled).toBe(true);
        expect(Alert.alert).toHaveBeenCalledWith("Can't start conversation", "You can't start a conversation with these people.");
        expect(DmGmAccessStore.expireServer).toHaveBeenCalledWith(serverUrl);
    });

    it('should leave any other error to the caller', () => {
        const handled = alertDmGmCreateDenial(serverUrl, intl, new Error('network'), 1);

        expect(handled).toBe(false);
        expect(Alert.alert).not.toHaveBeenCalled();
        expect(DmGmAccessStore.expireServer).not.toHaveBeenCalled();
    });
});
