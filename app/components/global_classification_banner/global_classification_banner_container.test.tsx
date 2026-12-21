// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {Text} from 'react-native';

import {fetchAccessControlAttributeFields} from '@actions/remote/classification';
import DatabaseManager from '@database/manager';
import {renderWithEverything} from '@test/intl-test-helper';

import GlobalClassificationBannerContainer from './global_classification_banner_container';

jest.mock('@actions/remote/classification', () => ({
    fetchAccessControlAttributeFields: jest.fn(),
}));

const serverUrl = 'banner-container.test.com';

const baseProps = {
    visible: false,
    levelName: '',
    color: '',
    classificationEnabled: false,
    hostName: 'global_banner',
};

describe('GlobalClassificationBannerContainer', () => {
    const renderContainer = () => {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        return renderWithEverything(
            <GlobalClassificationBannerContainer {...baseProps}>
                <Text>{'child'}</Text>
            </GlobalClassificationBannerContainer>,
            {database, serverUrl},
        );
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        await DatabaseManager.init([serverUrl]);
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should respect the cache when it mounts', async () => {
        renderContainer();

        expect(fetchAccessControlAttributeFields).toHaveBeenCalledTimes(1);
        expect(fetchAccessControlAttributeFields).toHaveBeenCalledWith(serverUrl);
    });
});
