// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import net from 'node:net';

import WebSocket from 'ws';

// The E2E stack publishes its OpenLDAP only as a WebSocket tunnel (wss://<ldap host>/tunnel) behind HTTP
// Basic auth, whose binary frames carry the raw LDAP bytes. This opens a TCP server on the loopback
// interface and pipes every connection to its own tunnel connection, so sso_ldap.ts can keep speaking
// plain TCP. The credentials only go into the Authorization header; they are never logged or put into an error.

export type LdapTunnelConfig = {
    url: string;
    username: string;
    password: string;
    timeoutMs?: number;
};

export type LdapTunnel = {
    host: string;
    port: number;
    close: () => Promise<void>;
};

const LOOPBACK = '127.0.0.1';
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * @param env - the environment holding LDAP_TUNNEL_URL, LDAP_TUNNEL_USERNAME and LDAP_TUNNEL_PASSWORD
 * @returns the tunnel config from the LDAP_TUNNEL_* variables, or undefined when no tunnel is set
 */
export const ldapTunnelConfigFrom = (env: Record<string, string | undefined>): LdapTunnelConfig | undefined => {
    const url = env.LDAP_TUNNEL_URL;
    if (!url) {
        return undefined;
    }
    return {url, username: env.LDAP_TUNNEL_USERNAME || 'ldap', password: env.LDAP_TUNNEL_PASSWORD || ''};
};

const basicAuth = (username: string, password: string) => `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

const pipe = (config: LdapTunnelConfig, socket: net.Socket) => {
    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const ws = new WebSocket(config.url, {
        headers: {Authorization: basicAuth(config.username, config.password)},
        handshakeTimeout: timeoutMs,
    });
    const queued: Buffer[] = [];
    let open = false;

    const end = () => {
        socket.destroy();
        if (ws.readyState === WebSocket.CONNECTING) {
            ws.terminate();
        } else if (ws.readyState === WebSocket.OPEN) {
            ws.close();
        }
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', end);
    socket.on('error', end);
    socket.on('close', end);
    socket.on('data', (chunk: Buffer) => {
        if (open) {
            ws.send(chunk, {binary: true});
        } else {
            queued.push(chunk);
        }
    });

    ws.on('open', () => {
        open = true;
        for (const chunk of queued.splice(0)) {
            ws.send(chunk, {binary: true});
        }
    });
    ws.on('message', (data: WebSocket.RawData) => {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        socket.write(bytes);
    });

    // The error text can echo the URL, so only the status code of a refused upgrade is kept, and only on stderr of the socket.
    ws.on('unexpected-response', (_request, response) => {
        socket.destroy(new Error(`the LDAP tunnel refused the connection with HTTP ${response.statusCode}`));
        ws.terminate();
    });
    ws.on('error', () => socket.destroy(new Error('the LDAP tunnel connection failed')));
    ws.on('close', () => socket.destroy());
};

/**
 * Starts a loopback TCP server that pipes each connection to the stack's LDAP tunnel.
 * @param config - the tunnel URL and its Basic credentials
 * @returns where to connect (127.0.0.1 and an ephemeral port) and how to stop it
 */
export const startLdapTunnel = (config: LdapTunnelConfig): Promise<LdapTunnel> => {
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        pipe(config, socket);
    });

    return new Promise((resolve, reject) => {
        server.once('error', () => reject(new Error('the LDAP tunnel could not listen on the loopback interface')));
        server.listen(0, LOOPBACK, () => {
            const address = server.address() as net.AddressInfo;
            resolve({
                host: LOOPBACK,
                port: address.port,
                close: () => new Promise<void>((done) => {
                    for (const socket of sockets) {
                        socket.destroy();
                    }
                    server.close(() => done());
                }),
            });
        });
    });
};
