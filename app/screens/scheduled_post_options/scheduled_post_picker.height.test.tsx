// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, screen} from '@testing-library/react-native';
import React from 'react';

import {HANDLE_HEIGHT, PADDING_TOP_MOBILE} from '@screens/bottom_sheet';
import {ScheduledPostOptions} from '@screens/scheduled_post_options/scheduled_post_picker';
import {renderWithEverything} from '@test/intl-test-helper';
import TestHelper from '@test/test_helper';

import {FOOTER_HEIGHT} from './footer';

import type Database from '@nozbe/watermelondb/Database';

type MockBottomSheetProps = {
    renderContent: () => React.ReactNode;
    snapPoints: [number, number];
    testID?: string;
};

jest.mock('@screens/bottom_sheet', () => {
    const actual = jest.requireActual('@screens/bottom_sheet');
    const MockReact = require('react');
    const {View} = require('react-native');
    const calls: MockBottomSheetProps[] = [];

    const MockBottomSheet = (props: MockBottomSheetProps) => {
        calls.push(props);
        return MockReact.createElement(
            View,
            {testID: `${props.testID}.screen`},
            props.renderContent(),
        );
    };

    return {
        __esModule: true,
        ...actual,
        __mockCalls: calls,
        default: MockBottomSheet,
    };
});

jest.mock('@screens/navigation', () => ({
    dismissBottomSheet: jest.fn(),
}));

jest.mock('@utils/snack_bar', () => ({
    showScheduledPostCreationErrorSnackbar: jest.fn(),
}));

describe('ScheduledPostOptions sheet height', () => {
    let database: Database;

    const baseProps = {
        currentUserTimezone: {
            automaticTimezone: 'America/New_York',
            manualTimezone: 'America/New_York',
            useAutomaticTimezone: true,
        },
        hasFiles: false,
        isRecurringEnabled: false,
    };

    beforeAll(async () => {
        const server = await TestHelper.setupServerDatabase();
        database = server.database;
    });

    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers({now: 1735693200000, doNotFake: ['nextTick']});
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const mockCalls = () => {
        return jest.requireMock<{__mockCalls: MockBottomSheetProps[]}>('@screens/bottom_sheet').__mockCalls;
    };

    const lastSnapPoints = () => mockCalls()[mockCalls().length - 1].snapPoints;

    const renderSheet = () => renderWithEverything(<ScheduledPostOptions {...baseProps}/>, {database});

    const fireContentLayout = (height: number) => {
        fireEvent(screen.getByTestId('scheduled_post_options.content'), 'layout', {
            nativeEvent: {layout: {height}},
        });
    };

    it('grows the sheet to the measured content height when labels wrap', () => {
        renderSheet();
        const estimatedHeight = lastSnapPoints()[1];

        fireContentLayout(400);

        expect(lastSnapPoints()).toEqual([1, HANDLE_HEIGHT + PADDING_TOP_MOBILE + 400 + FOOTER_HEIGHT]);
        expect(lastSnapPoints()[1]).toBeGreaterThan(estimatedHeight);
    });

    it('shrinks the sheet to the measured content height when fewer presets render', () => {
        renderSheet();
        const estimatedHeight = lastSnapPoints()[1];

        fireContentLayout(139);

        expect(lastSnapPoints()).toEqual([1, HANDLE_HEIGHT + PADDING_TOP_MOBILE + 139 + FOOTER_HEIGHT]);
        expect(lastSnapPoints()[1]).toBeLessThan(estimatedHeight);
    });
});
