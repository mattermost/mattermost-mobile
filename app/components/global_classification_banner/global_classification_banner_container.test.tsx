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
    channelAttributesEnabled: false,
    postAttributesEnabled: false,
    hostName: 'global_banner',
};

describe('GlobalClassificationBannerContainer', () => {
    const renderContainer = async (props: Partial<typeof baseProps>) => {
        const {database} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const ui = (overrides: Partial<typeof baseProps>) => (
            <GlobalClassificationBannerContainer
                {...baseProps}
                {...props}
                {...overrides}
            >
                <Text>{'child'}</Text>
            </GlobalClassificationBannerContainer>
        );
        const result = renderWithEverything(ui({}), {database, serverUrl});
        return {...result, rerenderWith: (overrides: Partial<typeof baseProps>) => result.rerender(ui(overrides))};
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        await DatabaseManager.init([serverUrl]);
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should respect the cache when it mounts', async () => {
        await renderContainer({postAttributesEnabled: true});

        expect(fetchAccessControlAttributeFields).toHaveBeenCalledTimes(1);
        expect(fetchAccessControlAttributeFields).toHaveBeenCalledWith(serverUrl, false);
    });

    it('should force the fetch when post attributes are turned on or off for the same server', async () => {
        const {rerenderWith} = await renderContainer({});

        rerenderWith({postAttributesEnabled: true});
        expect(fetchAccessControlAttributeFields).toHaveBeenLastCalledWith(serverUrl, true);

        rerenderWith({postAttributesEnabled: false});
        expect(fetchAccessControlAttributeFields).toHaveBeenLastCalledWith(serverUrl, true);
        expect(fetchAccessControlAttributeFields).toHaveBeenCalledTimes(3);
    });

    it('should force the fetch when channel attributes are turned on', async () => {
        const {rerenderWith} = await renderContainer({});

        rerenderWith({channelAttributesEnabled: true});

        expect(fetchAccessControlAttributeFields).toHaveBeenLastCalledWith(serverUrl, true);
    });
});
