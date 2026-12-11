// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {type Database} from '@nozbe/watermelondb';
import {screen} from '@testing-library/react-native';
import React from 'react';

import {Preferences, Screens} from '@constants';
import DatabaseManager from '@database/manager';
import {renderWithEverything} from '@test/intl-test-helper';

import EnhancedMarkdown from './index';

const serverUrl = 'markdown-index.test.com';

describe('Markdown (enhanced) - CustomUrlSchemes wiring', () => {
    let database: Database;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.serverDatabases[serverUrl]!.database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    const baseProps = {
        baseTextStyle: {},
        textStyles: {},
        blockStyles: {},
        theme: Preferences.THEMES.denim,
        location: Screens.CHANNEL,
        value: '[link](server-custom:action)',
    } as const;

    it('should render a server-configured custom scheme as a clickable link', async () => {
        const operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
        await operator.handleConfigs({
            configs: [{id: 'CustomUrlSchemes', value: 'server-custom'}],
            configsToDelete: [],
            prepareRecordsOnly: false,
        });

        renderWithEverything(
            <EnhancedMarkdown {...baseProps}/>,
            {database, serverUrl},
        );

        const links = await screen.findAllByTestId('markdown_link');
        expect(links).toHaveLength(1);
    });

    it('should not render an unconfigured custom scheme as a clickable link', async () => {
        renderWithEverything(
            <EnhancedMarkdown {...baseProps}/>,
            {database, serverUrl},
        );

        // Label should still render even though the link is not clickable
        await screen.findByText('link');
        expect(screen.queryAllByTestId('markdown_link')).toHaveLength(0);
    });
});
