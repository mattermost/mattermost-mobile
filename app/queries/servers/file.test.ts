// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {firstValueFrom} from 'rxjs';

import {markLocalFileAccessed} from '@actions/local/file';
import DatabaseManager from '@database/manager';
import TestHelper from '@test/test_helper';

import {observeAccessedFiles} from './file';

import type ServerDataOperator from '@database/operator/server_data_operator';

describe('observeAccessedFiles', () => {
    const serverUrl = 'accessedfiles.test.com';
    let operator: ServerDataOperator;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        operator = DatabaseManager.serverDatabases[serverUrl]!.operator;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
        jest.restoreAllMocks();
    });

    it('should return only files opened or saved on this device, most recent first', async () => {
        const files = ['never', 'older', 'newer'].map((id) => TestHelper.fakeFileInfo({id, post_id: 'post1'}));
        await operator.handleFiles({files, prepareRecordsOnly: false});

        const now = jest.spyOn(Date, 'now');
        now.mockReturnValue(100);
        await markLocalFileAccessed(serverUrl, 'older', '/cache/older');
        now.mockReturnValue(200);
        await markLocalFileAccessed(serverUrl, 'newer', '/cache/newer');

        const accessed = await firstValueFrom(observeAccessedFiles(operator.database));

        expect(accessed.map((f) => f.id)).toEqual(['newer', 'older']);
    });
});
