// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, waitFor} from '@testing-library/react-native';
import React, {type ComponentProps} from 'react';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import ChannelAttributesMissingNotice from '@components/channel_attributes_missing_notice';
import {General} from '@constants';
import {CHANNEL_BANNER_HEIGHT} from '@constants/view';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import Channel from './channel';
import ChannelContent from './channel_content';

import type {ChannelAttributeField} from '@utils/channel_attributes';

jest.mock('@actions/app/global');
jest.mock('@calls/components/floating_call_container', () => jest.fn(() => null));
jest.mock('@components/channel_attributes_missing_notice', () => jest.fn(() => null));
jest.mock('@hooks/android_back_handler');
jest.mock('@hooks/header', () => ({useDefaultHeaderHeight: () => 100}));
jest.mock('./channel_content', () => jest.fn(() => null));
jest.mock('./header', () => jest.fn(() => null));
jest.mock('./use_gm_as_dm_notice');
jest.mock('react-native-safe-area-context', () => {
    const mockSafeAreaContext = jest.requireActual('react-native-safe-area-context/jest/mock').default;
    return {
        ...mockSafeAreaContext,
        useSafeAreaInsets: jest.fn(() => ({top: 0, bottom: 0, left: 0, right: 0})),
    };
});

const DEFAULT_HEADER_HEIGHT = 100;
const NOTICE_HEIGHT = 40;
const STATUS_BAR_INSET = 24;

const fields = [{id: 'f1', name: 'sensitivity', type: 'select', attrs: {required: true}} as ChannelAttributeField];

const baseProps: ComponentProps<typeof Channel> = {
    channelId: 'channel-1',
    showJoinCallBanner: false,
    isInACall: false,
    isCallsEnabledInChannel: false,
    groupCallsAllowed: false,
    showIncomingCalls: false,
    dismissedGMasDMNotice: [],
    currentUserId: 'user-1',
    channelType: General.OPEN_CHANNEL,
    hasGMasDMFeature: false,
    includeChannelBanner: false,
    scheduledPostCount: 0,
    missingAttributeFields: [],
};

const lastContentProps = () => jest.mocked(ChannelContent).mock.lastCall![0];
const lastNoticeProps = () => jest.mocked(ChannelAttributesMissingNotice).mock.lastCall![0];

describe('Channel', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(useSafeAreaInsets).mockReturnValue({top: 0, bottom: 0, left: 0, right: 0});
    });

    it('should not mount the missing attributes notice when no value is missing', async () => {
        renderWithIntlAndTheme(<Channel {...baseProps}/>);

        await waitFor(() => expect(ChannelContent).toHaveBeenCalled());

        expect(ChannelAttributesMissingNotice).not.toHaveBeenCalled();
        expect(lastContentProps().postListTopInset).toBe(0);
    });

    it('should push the top of the post list below the notice once it is measured', async () => {
        renderWithIntlAndTheme(
            <Channel
                {...baseProps}
                missingAttributeFields={fields}
            />,
        );

        await waitFor(() => expect(ChannelAttributesMissingNotice).toHaveBeenCalled());
        expect(lastNoticeProps().fields).toBe(fields);

        act(() => {
            lastNoticeProps().onHeightChange(NOTICE_HEIGHT);
        });

        // The list starts at its margin; it needs room down to the notice's bottom edge plus 8.
        const noticeBottom = lastNoticeProps().top + NOTICE_HEIGHT;
        expect(lastContentProps().postListTopInset).toBe((noticeBottom + 8) - lastContentProps().marginTop);
    });

    it('should measure the inset from below the status bar inset and the channel banner on a phone', async () => {
        jest.mocked(useSafeAreaInsets).mockReturnValue({top: STATUS_BAR_INSET, bottom: 0, left: 0, right: 0});
        renderWithIntlAndTheme(
            <Channel
                {...baseProps}
                includeChannelBanner={true}
                missingAttributeFields={fields}
            />,
        );

        await waitFor(() => expect(ChannelAttributesMissingNotice).toHaveBeenCalled());
        act(() => {
            lastNoticeProps().onHeightChange(NOTICE_HEIGHT);
        });

        // List top: header minus the status bar, plus the banner. Notice: header + banner + 8.
        const listTop = (DEFAULT_HEADER_HEIGHT - STATUS_BAR_INSET) + CHANNEL_BANNER_HEIGHT;
        const noticeBottom = DEFAULT_HEADER_HEIGHT + CHANNEL_BANNER_HEIGHT + 8 + NOTICE_HEIGHT;
        expect(lastContentProps().postListTopInset).toBe((noticeBottom + 8) - listTop);
        expect(lastContentProps().postListTopInset).toBe(80);
    });
});
