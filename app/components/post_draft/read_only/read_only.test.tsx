// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {fetchDmGmDecisionsIfNeeded} from '@actions/remote/dm_gm_access';
import {DmGmScope} from '@store/dm_gm_access_store';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import ReadOnly from './index';

jest.mock('@actions/remote/dm_gm_access', () => ({
    fetchDmGmDecisionsIfNeeded: jest.fn(),
}));

const READ_ONLY_TEXT = 'This channel is read-only.';
const WRITE_DENIED_TEXT = 'You do not have permission to post in this channel.';

describe('components/post_draft/read_only', () => {
    it('should explain that the channel is read-only', () => {
        const {getByText, queryByText} = renderWithIntlAndTheme(<ReadOnly/>);

        expect(getByText(READ_ONLY_TEXT)).toBeTruthy();
        expect(queryByText(WRITE_DENIED_TEXT)).toBeNull();
    });

    it('should explain that posting is denied when a channel policy denies writing', () => {
        const {getByText, queryByText} = renderWithIntlAndTheme(<ReadOnly writeDenied={true}/>);

        expect(getByText(WRITE_DENIED_TEXT)).toBeTruthy();
        expect(queryByText(READ_ONLY_TEXT)).toBeNull();
    });

    it('should explain that the people in a direct or group message deny writing, and ask for the session answer', () => {
        const {getByText} = renderWithIntlAndTheme(
            <ReadOnly
                writeDenied={true}
                isDmGm={true}
                dmGmWriteScope={DmGmScope.PerConversation}
            />,
        );

        expect(getByText("You can't send messages to the people in this conversation.")).toBeTruthy();
        expect(fetchDmGmDecisionsIfNeeded).toHaveBeenCalledTimes(1);
    });

    it('should explain that direct and group messages are denied when the session answer denies them all', () => {
        const {getByText} = renderWithIntlAndTheme(
            <ReadOnly
                writeDenied={true}
                isDmGm={true}
                dmGmWriteScope={DmGmScope.Denied}
            />,
        );

        expect(getByText('You do not have permission to send direct or group messages.')).toBeTruthy();
    });

    it('should keep to this conversation when the session answer is not known', () => {
        const {getByText} = renderWithIntlAndTheme(
            <ReadOnly
                writeDenied={true}
                isDmGm={true}
            />,
        );

        expect(getByText("You can't send messages in this conversation.")).toBeTruthy();
    });
});
