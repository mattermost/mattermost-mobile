// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {describe, it} from 'node:test';

import {WebSocketServer, type WebSocket} from 'ws';

import {ldapTunnelConfigFrom, startLdapTunnel, type LdapTunnel} from './sso_ldap_tunnel';

type FakeTunnel = {url: string; authorizations: Array<string | undefined>; upstreamsClosed: Array<Promise<void>>; close: () => Promise<void>};

// A tunnel that echoes every frame back upper-cased, and refuses any Authorization but the expected one.
const startFakeTunnel = async (expectedAuthorization: string): Promise<FakeTunnel> => {
    const authorizations: Array<string | undefined> = [];
    const upstreamsClosed: Array<Promise<void>> = [];
    const server = http.createServer();
    const wss = new WebSocketServer({noServer: true});
    server.on('upgrade', (request, socket, head) => {
        authorizations.push(request.headers.authorization);
        if (request.headers.authorization !== expectedAuthorization) {
            socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
            return;
        }
        wss.handleUpgrade(request, socket, head, (ws: WebSocket) => {
            upstreamsClosed.push(new Promise<void>((resolve) => ws.once('close', () => resolve())));
            ws.on('message', (data, isBinary) => {
                assert.equal(isBinary, true);
                ws.send(Buffer.from(data as Buffer).toString('latin1').toUpperCase(), {binary: true});
            });
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address() as net.AddressInfo;
    return {
        url: `ws://127.0.0.1:${port}/tunnel`,
        authorizations,
        upstreamsClosed,
        close: async () => {
            for (const client of wss.clients) {
                client.terminate();
            }
            await new Promise<void>((resolve) => server.close(() => resolve()));
        },
    };
};

const roundTrip = (tunnel: LdapTunnel, payload: string): Promise<string> => {
    return new Promise((resolve, reject) => {
        const socket = net.connect({host: tunnel.host, port: tunnel.port});
        socket.setTimeout(5000, () => {
            socket.destroy();
            reject(new Error('timed out'));
        });
        socket.once('error', reject);
        socket.once('data', (chunk) => {
            socket.destroy();
            resolve(chunk.toString('latin1'));
        });

        // Written before the tunnel is open, so it also covers the queue
        socket.write(payload);
    });
};

describe('startLdapTunnel', () => {
    const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

    it('should carry bytes both ways over a tunnel that needs Basic auth, on a loopback ephemeral port', async (t) => {
        const fake = await startFakeTunnel(basic('ldap', 'tok'));
        t.after(fake.close);
        const tunnel = await startLdapTunnel({url: fake.url, username: 'ldap', password: 'tok'});
        t.after(tunnel.close);

        assert.equal(tunnel.host, '127.0.0.1');
        assert.ok(tunnel.port > 0);
        assert.equal(await roundTrip(tunnel, 'ldap bytes'), 'LDAP BYTES');
        assert.deepEqual(fake.authorizations, [basic('ldap', 'tok')]);
    });

    it('should open one tunnel connection for each TCP connection', async (t) => {
        const fake = await startFakeTunnel(basic('ldap', 'tok'));
        t.after(fake.close);
        const tunnel = await startLdapTunnel({url: fake.url, username: 'ldap', password: 'tok'});
        t.after(tunnel.close);

        const answers = await Promise.all([roundTrip(tunnel, 'a'), roundTrip(tunnel, 'b')]);

        assert.deepEqual(answers.sort(), ['A', 'B']);
        assert.equal(fake.authorizations.length, 2);
    });

    it('should send no tunnel message above 64 KiB, however much one TCP write carries', async (t) => {
        const sizes: number[] = [];
        const server = http.createServer();
        const wss = new WebSocketServer({noServer: true});
        server.on('upgrade', (request, socket, head) => {
            wss.handleUpgrade(request, socket, head, (ws: WebSocket) => {
                ws.on('message', (data) => {
                    sizes.push((data as Buffer).length);
                });
            });
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const {port} = server.address() as net.AddressInfo;
        t.after(async () => {
            for (const client of wss.clients) {
                client.terminate();
            }
            await new Promise<void>((resolve) => server.close(() => resolve()));
        });
        const tunnel = await startLdapTunnel({url: `ws://127.0.0.1:${port}/tunnel`, username: 'ldap', password: 'tok'});
        t.after(tunnel.close);

        const total = 200 * 1024;
        await new Promise<void>((resolve, reject) => {
            const socket = net.connect({host: tunnel.host, port: tunnel.port});
            socket.once('error', reject);
            socket.write(Buffer.alloc(total, 1), () => {
                const started = Date.now();
                const wait = setInterval(() => {
                    if (sizes.reduce((sum, size) => sum + size, 0) >= total || Date.now() - started > 5000) {
                        clearInterval(wait);
                        socket.destroy();
                        resolve();
                    }
                }, 20);
            });
        });

        assert.equal(sizes.reduce((sum, size) => sum + size, 0), total);
        assert.ok(sizes.every((size) => size <= 64 * 1024));
    });

    it('should close the TCP connection without echoing the credentials when the tunnel refuses them', async (t) => {
        const fake = await startFakeTunnel(basic('ldap', 'right'));
        t.after(fake.close);
        const tunnel = await startLdapTunnel({url: fake.url, username: 'ldap', password: 'wrong-secret'});
        t.after(tunnel.close);

        const outcome = await new Promise<string>((resolve) => {
            const socket = net.connect({host: tunnel.host, port: tunnel.port});
            socket.on('error', (error) => resolve(`error ${error.message}`));
            socket.on('close', () => resolve('closed'));
            socket.write('x');
        });

        assert.ok(outcome === 'closed' || outcome.startsWith('error'));
        assert.equal(outcome.includes('wrong-secret'), false);
    });

    it('should close the upstream tunnel connections, not only the local server, when it closes', async (t) => {
        const fake = await startFakeTunnel(basic('ldap', 'tok'));
        t.after(fake.close);
        const tunnel = await startLdapTunnel({url: fake.url, username: 'ldap', password: 'tok'});
        assert.equal(await roundTrip(tunnel, 'x'), 'X');
        assert.equal(fake.upstreamsClosed.length, 1);

        await tunnel.close();

        await Promise.all(fake.upstreamsClosed);
    });

    it('should stop listening on close', async (t) => {
        const fake = await startFakeTunnel(basic('ldap', 'tok'));
        t.after(fake.close);
        const tunnel = await startLdapTunnel({url: fake.url, username: 'ldap', password: 'tok'});
        await tunnel.close();

        await assert.rejects(roundTrip(tunnel, 'x'));
    });
});

describe('ldapTunnelConfigFrom', () => {
    it('should return nothing when no tunnel URL is set', () => {
        assert.equal(ldapTunnelConfigFrom({LDAP_TUNNEL_PASSWORD: 'x'}), undefined);
    });

    it('should read the URL and credentials, defaulting the user to ldap', () => {
        assert.deepEqual(ldapTunnelConfigFrom({LDAP_TUNNEL_URL: 'wss://h/tunnel', LDAP_TUNNEL_PASSWORD: 'p'}), {url: 'wss://h/tunnel', username: 'ldap', password: 'p'});
    });
});
