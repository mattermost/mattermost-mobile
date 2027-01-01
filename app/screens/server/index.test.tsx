// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, waitFor} from '@testing-library/react-native';
import React from 'react';

import {Launch} from '@constants';
import Preferences from '@constants/preferences';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';
import {getServerUrlAfterRedirect} from '@utils/url';

import Server from './index';

jest.mock('@utils/url', () => ({
    ...jest.requireActual('@utils/url'),
    getServerUrlAfterRedirect: jest.fn(),
}));

jest.mock('@hooks/screen_transition_animation', () => ({
    useScreenTransitionAnimation: () => ({}),
}));

describe('Server screen', () => {
    const theme = Preferences.THEMES.denim;

    const connect = async (serverUrl: string) => {
        const screen = renderWithIntlAndTheme(
            <Server
                theme={theme}
                launchType={Launch.Normal}
            />,
        );
        fireEvent.changeText(screen.getByTestId('server_form.server_url.input'), serverUrl);
        fireEvent.changeText(screen.getByTestId('server_form.server_display_name.input'), 'Server');
        await act(async () => {
            fireEvent.press(screen.getByTestId('server_form.connect.button'));
        });
        return screen;
    };

    beforeEach(() => {
        jest.clearAllMocks();

        // clearAllMocks keeps queued mockResolvedValueOnce values; drop any the previous test left unused
        jest.mocked(getServerUrlAfterRedirect).mockReset();
    });

    it('should not fall back to HTTP when the user typed https://', async () => {
        jest.mocked(getServerUrlAfterRedirect).
            mockResolvedValueOnce({error: 'https failure'}).
            mockResolvedValueOnce({error: 'http failure'});

        const screen = await connect('https://example.com');

        await waitFor(() => expect(screen.getByText('https failure')).toBeVisible());
        expect(screen.queryByText('http failure')).toBeNull();
        expect(getServerUrlAfterRedirect).toHaveBeenCalledTimes(1);
        expect(jest.mocked(getServerUrlAfterRedirect).mock.calls[0][0]).toBe('https://example.com');
    });

    it('should not fall back to HTTP when the https:// URL has leading whitespace', async () => {
        jest.mocked(getServerUrlAfterRedirect).
            mockResolvedValueOnce({error: 'https failure'}).
            mockResolvedValueOnce({error: 'http failure'});

        const screen = await connect('  https://example.com');

        await waitFor(() => expect(screen.getByText('https failure')).toBeVisible());
        expect(getServerUrlAfterRedirect).toHaveBeenCalledTimes(1);
    });

    it('should still fall back to HTTP when no scheme was typed', async () => {
        jest.mocked(getServerUrlAfterRedirect).
            mockResolvedValueOnce({error: 'https failure'}).
            mockResolvedValueOnce({error: 'http failure'});

        const screen = await connect('example.com');

        await waitFor(() => expect(screen.getByText('http failure')).toBeVisible());
        expect(getServerUrlAfterRedirect).toHaveBeenCalledTimes(2);
        expect(jest.mocked(getServerUrlAfterRedirect).mock.calls[1][1]).toBe(true);
    });
});
