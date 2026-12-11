// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import http from 'node:http';
import {afterEach, describe, it} from 'node:test';

import {inbucketConfigFrom, waitForMailboxBody, type InbucketConfig} from './sso_inbucket';

import type {AddressInfo} from 'node:net';

const AUTH = `Basic ${Buffer.from('inbucket:secret-token').toString('base64')}`;

const startInbucket = async (mailboxes: () => Record<string, unknown[]>) => {
    const seen: Array<{path: string; authorization?: string}> = [];
    const server = http.createServer((request, response) => {
        seen.push({path: request.url ?? '', authorization: request.headers.authorization});
        if (request.headers.authorization !== AUTH) {
            response.writeHead(401).end();
            return;
        }
        const [, , , , name, id] = (request.url ?? '').split('/');
        const entries = mailboxes()[decodeURIComponent(name ?? '')] ?? [];
        const body = id ? entries.find((entry: any) => entry.id === id) : entries.map(({id: entryId, date}: any) => ({id: entryId, date}));
        response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const config: InbucketConfig = {url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, username: 'inbucket', password: 'secret-token'};
    return {config, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve()))};
};

describe('waitForMailboxBody', () => {
    const cleanups: Array<() => Promise<void>> = [];
    afterEach(async () => {
        await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
    });

    it('should return the text and HTML of the newest message, sending Basic auth', async () => {
        const inbucket = await startInbucket(() => ({
            alice: [
                {id: 'old', date: '2026-01-01T00:00:00Z', body: {text: 'old', html: ''}},
                {id: 'new', date: '2026-01-02T00:00:00Z', body: {text: 'join ', html: '<a>now</a>'}},
            ],
        }));
        cleanups.push(inbucket.close);

        assert.equal(await waitForMailboxBody(inbucket.config, 'alice'), 'join <a>now</a>');
        assert.deepEqual(inbucket.seen.map((request) => request.path), ['/api/v1/mailbox/alice', '/api/v1/mailbox/alice/new']);
    });

    it('should keep looking until a message arrives', async () => {
        let arrived = false;
        const inbucket = await startInbucket(() => ({bob: arrived ? [{id: '1', date: '2026-01-01T00:00:00Z', body: {text: 'hi'}}] : []}));
        cleanups.push(inbucket.close);
        setTimeout(() => {
            arrived = true;
        }, 50);

        assert.equal(await waitForMailboxBody(inbucket.config, 'bob', {intervalMs: 20}), 'hi');
    });

    it('should retry when the message body read fails with a 5xx', async () => {
        let bodyReads = 0;
        const server = http.createServer((request, response) => {
            if ((request.url ?? '').endsWith('/api/v1/mailbox/carol')) {
                response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify([{id: '1', date: '2026-01-01T00:00:00Z'}]));
                return;
            }
            bodyReads++;
            if (bodyReads === 1) {
                response.writeHead(503).end();
                return;
            }
            response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({body: {text: 'ok'}}));
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
        const config: InbucketConfig = {url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, username: 'inbucket', password: 'secret-token'};

        assert.equal(await waitForMailboxBody(config, 'carol', {intervalMs: 10}), 'ok');
        assert.equal(bodyReads, 2);
    });

    it('should give up with an error that names the mailbox but not the credentials', async () => {
        const inbucket = await startInbucket(() => ({}));
        cleanups.push(inbucket.close);

        await assert.rejects(waitForMailboxBody(inbucket.config, 'nobody', {timeoutMs: 50, intervalMs: 10}), (error: Error) => error.message.includes('nobody') && !error.message.includes('secret-token'));
    });

    it('should report only the status when Inbucket refuses the credentials', async () => {
        const inbucket = await startInbucket(() => ({}));
        cleanups.push(inbucket.close);

        await assert.rejects(waitForMailboxBody({...inbucket.config, password: 'wrong-secret'}, 'x'), (error: Error) => error.message === 'Inbucket request failed with HTTP 401');
    });
});

describe('inbucketConfigFrom', () => {
    it('should return nothing when INBUCKET_URL is unset', () => {
        assert.equal(inbucketConfigFrom({INBUCKET_PASSWORD: 'x'}), undefined);
    });

    it('should read the variables, trim a trailing slash and default the user to inbucket', () => {
        assert.deepEqual(inbucketConfigFrom({INBUCKET_URL: 'https://mail.example.com/', INBUCKET_PASSWORD: 'p'}), {url: 'https://mail.example.com', username: 'inbucket', password: 'p'});
    });
});
