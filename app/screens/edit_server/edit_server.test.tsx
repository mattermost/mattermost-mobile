// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, waitFor} from '@testing-library/react-native';
import React from 'react';

import Preferences from '@constants/preferences';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';
import {getServerUrlAfterRedirect} from '@utils/url';

import EditServer from './edit_server';

import type ServersModel from '@typings/database/models/app/servers';

jest.mock('@utils/url', () => ({
    ...jest.requireActual('@utils/url'),
    getServerUrlAfterRedirect: jest.fn(),
}));

describe('EditServer', () => {
    const theme = Preferences.THEMES.denim;

    const saveWithNewSecret = async (url: string) => {
        const server = {url, displayName: 'Server'} as ServersModel;
        const screen = renderWithIntlAndTheme(
            <EditServer
                server={server}
                theme={theme}
            />,
        );

        // Validation only runs when the preauth secret changed
        fireEvent.press(screen.getByTestId('edit_server_form.advanced_options.toggle'));
        fireEvent.changeText(screen.getByTestId('edit_server_form.preauth_secret.input'), 'new-secret');
        await act(async () => {
            fireEvent.press(screen.getByTestId('edit_server_form.save.button'));
        });
        return screen;
    };

    beforeEach(() => {
        jest.clearAllMocks();

        // clearAllMocks keeps queued mockResolvedValueOnce values; drop any the previous test left unused
        jest.mocked(getServerUrlAfterRedirect).mockReset();
    });

    it('should not fall back to HTTP when the saved URL is https://', async () => {
        jest.mocked(getServerUrlAfterRedirect).
            mockResolvedValueOnce({error: 'https failure'}).
            mockResolvedValueOnce({error: 'http failure'});

        const screen = await saveWithNewSecret('https://example.com');

        await waitFor(() => expect(screen.getByText('https failure')).toBeVisible());
        expect(screen.queryByText('http failure')).toBeNull();
        expect(getServerUrlAfterRedirect).toHaveBeenCalledTimes(1);
        expect(jest.mocked(getServerUrlAfterRedirect).mock.calls[0][0]).toBe('https://example.com');
    });

    it('should still retry once when the saved URL is http://', async () => {
        jest.mocked(getServerUrlAfterRedirect).
            mockResolvedValueOnce({error: 'first failure'}).
            mockResolvedValueOnce({error: 'http failure'});

        const screen = await saveWithNewSecret('http://example.com');

        await waitFor(() => expect(screen.getByText('http failure')).toBeVisible());
        expect(getServerUrlAfterRedirect).toHaveBeenCalledTimes(2);
        expect(jest.mocked(getServerUrlAfterRedirect).mock.calls[1][1]).toBe(true);
    });
});
