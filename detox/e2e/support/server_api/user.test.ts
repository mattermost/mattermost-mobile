// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';

import {AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig} from 'axios';

import {client} from './client';
import {apiLogout} from './user';

const BASE_URL = 'http://unit-test.invalid';
const previousAdapter = client.defaults.adapter;

const response = (config: InternalAxiosRequestConfig, data: unknown, status = 200): AxiosResponse => ({
    config,
    data,
    status,
    statusText: '',
    headers: {},
});

describe('apiLogout', () => {
    afterEach(() => {
        client.defaults.adapter = previousAdapter;
    });

    it('should return a server error instead of throwing', async () => {
        client.defaults.adapter = (async (config) => {
            const failedResponse = response(config, {message: 'internal error'}, 500);
            throw new AxiosError('Request failed with status code 500', AxiosError.ERR_BAD_RESPONSE, config, undefined, failedResponse);
        }) as AxiosAdapter;

        const result = await apiLogout(BASE_URL);

        assert.equal(result.status, 500);
        assert.deepEqual(result.error, {message: 'internal error'});
    });
});
