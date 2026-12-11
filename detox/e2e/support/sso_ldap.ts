// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import net from 'node:net';

// The stack's OpenLDAP starts with only its root entry, and the specs need directory users of their
// own, so this adds and removes them over LDAP from the test runner. It speaks the few operations it
// needs (simple bind, add, delete, unbind) directly, so the Detox package needs no LDAP library.

export type LdapUser = {
    username: string;
    password: string;
    email: string;
    firstName: string;
    lastName: string;
};

export type LdapConnectionConfig = {
    host: string;
    port: number;
    bindDn: string;
    bindPassword: string;
    timeoutMs?: number;
};

export type LdapResult = {
    messageId: number;
    opTag: number;
    resultCode: number;
    diagnostic: string;
};

const TAG_SEQUENCE = 0x30;
const TAG_SET = 0x31;
const TAG_INTEGER = 0x02;
const TAG_OCTET_STRING = 0x04;
const TAG_BIND_REQUEST = 0x60;
const TAG_UNBIND_REQUEST = 0x42;
const TAG_ADD_REQUEST = 0x68;
const TAG_DELETE_REQUEST = 0x4a;
const TAG_SIMPLE_AUTH = 0x80;

const LDAP_VERSION = 3;
const SUCCESS = 0;
const ENTRY_ALREADY_EXISTS = 68;
const NO_SUCH_OBJECT = 32;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_LDAP_PORT = 389;
const SHORT_LENGTH_LIMIT = 0x80;
const BYTE = 0x100;

const lengthBytes = (length: number): number[] => {
    if (length < SHORT_LENGTH_LIMIT) {
        return [length];
    }
    if (length < BYTE) {
        return [0x81, length];
    }
    return [0x82, Math.floor(length / BYTE), length % BYTE];
};

/**
 * Encodes one BER element.
 * @param tag - the tag byte
 * @param content - the encoded content
 * @returns the element
 */
export const berTlv = (tag: number, content: Buffer = Buffer.alloc(0)): Buffer => {
    return Buffer.concat([Buffer.from([tag, ...lengthBytes(content.length)]), content]);
};

const berInteger = (value: number) => berTlv(TAG_INTEGER, Buffer.from([value]));
const berOctets = (value: string, tag = TAG_OCTET_STRING) => berTlv(tag, Buffer.from(value, 'utf8'));
const berGroup = (tag: number, ...parts: Buffer[]) => berTlv(tag, Buffer.concat(parts));

/**
 * @param messageId - the id the server echoes in its answer
 * @param operation - an encoded request
 * @returns the LDAP message that carries the request
 */
export const ldapMessage = (messageId: number, operation: Buffer): Buffer => berGroup(TAG_SEQUENCE, berInteger(messageId), operation);

export const encodeBindRequest = (dn: string, password: string): Buffer => {
    return berGroup(TAG_BIND_REQUEST, berInteger(LDAP_VERSION), berOctets(dn), berOctets(password, TAG_SIMPLE_AUTH));
};

export const encodeAddRequest = (dn: string, attributes: Record<string, string[]>): Buffer => {
    const encoded = Object.entries(attributes).map(([type, values]) => {
        return berGroup(TAG_SEQUENCE, berOctets(type), berGroup(TAG_SET, ...values.map((value) => berOctets(value))));
    });
    return berGroup(TAG_ADD_REQUEST, berOctets(dn), berGroup(TAG_SEQUENCE, ...encoded));
};

export const encodeDeleteRequest = (dn: string): Buffer => berTlv(TAG_DELETE_REQUEST, Buffer.from(dn, 'utf8'));

export const encodeUnbindRequest = (): Buffer => berTlv(TAG_UNBIND_REQUEST);

type Tlv = {tag: number; start: number; end: number};

/**
 * Reads the header of the BER element at an offset.
 * @param buffer - the received bytes
 * @param offset - where the element starts
 * @returns its tag and the range of its content; undefined when the bytes do not hold the whole header
 */
export const readTlv = (buffer: Buffer, offset = 0): Tlv | undefined => {
    const tag = buffer[offset];
    const first = buffer[offset + 1];
    if (tag === undefined || first === undefined) {
        return undefined;
    }
    if (first < SHORT_LENGTH_LIMIT) {
        return {tag, start: offset + 2, end: offset + 2 + first};
    }
    const count = first - SHORT_LENGTH_LIMIT;
    if (offset + 2 + count > buffer.length) {
        return undefined;
    }
    let length = 0;
    for (let index = 0; index < count; index++) {
        length = (length * BYTE) + (buffer[offset + 2 + index] ?? 0);
    }
    return {tag, start: offset + 2 + count, end: offset + 2 + count + length};
};

/**
 * @param buffer - bytes received so far
 * @returns the length of the first whole LDAP message in them, or undefined while it is incomplete
 */
export const wholeMessageLength = (buffer: Buffer): number | undefined => {
    const header = readTlv(buffer);
    return header && header.end <= buffer.length ? header.end : undefined;
};

/**
 * Reads the result of a bind, add or delete from an LDAP message.
 * @param message - one whole LDAP message
 * @returns the message id, the response type, the result code and the server's diagnostic text
 */
export const parseLdapResult = (message: Buffer): LdapResult => {
    const outer = readTlv(message);
    const id = outer && readTlv(message, outer.start);
    const operation = id && readTlv(message, id.end);
    const code = operation && readTlv(message, operation.start);
    if (!outer || !id || !operation || !code || code.end - code.start < 1) {
        throw new Error('parseLdapResult: not an LDAP response');
    }
    const matchedDn = readTlv(message, code.end);
    const diagnostic = matchedDn && readTlv(message, matchedDn.end);
    return {
        messageId: message[id.start] ?? 0,
        opTag: operation.tag,
        resultCode: message[code.end - 1] ?? 0,
        diagnostic: diagnostic ? message.subarray(diagnostic.start, diagnostic.end).toString('utf8') : '',
    };
};

/**
 * One connection that sends a request at a time and waits for its answer.
 */
class LdapSession {
    private buffer = Buffer.alloc(0);
    private nextMessageId = 1;
    private pending?: {messageId: number; resolve: (result: LdapResult) => void; reject: (error: Error) => void};
    private failure?: Error;

    constructor(private socket: net.Socket) {
        socket.on('data', this.onData);
        socket.on('error', (error) => this.fail(error));
        socket.on('timeout', () => this.fail(new Error('the LDAP server did not answer in time')));
        socket.on('close', () => this.fail(new Error('the LDAP connection closed')));
    }

    private fail = (error: Error) => {
        this.failure ??= error;
        this.pending?.reject(this.failure);
        this.pending = undefined;
        this.socket.destroy();
    };

    private onData = (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (let length = wholeMessageLength(this.buffer); length !== undefined && this.pending; length = wholeMessageLength(this.buffer)) {
            const message = this.buffer.subarray(0, length);
            this.buffer = this.buffer.subarray(length);
            let result: LdapResult;
            try {
                result = parseLdapResult(message);
            } catch (error) {
                // A malformed answer must settle the request, or the spec waits for the socket timeout.
                const {reject} = this.pending;
                this.pending = undefined;
                reject(error instanceof Error ? error : new Error('the LDAP server sent an unreadable answer'));
                return;
            }
            if (result.messageId !== this.pending.messageId) {
                // Not the answer to the request in flight (e.g. an unsolicited notice with message id 0)
                continue;
            }
            const {resolve} = this.pending;
            this.pending = undefined;
            resolve(result);
        }
    };

    /**
     * @param operation - an encoded bind, add or delete request
     * @returns the server's result; it throws when the connection fails, not when the server refuses
     */
    request = (operation: Buffer): Promise<LdapResult> => {
        if (this.failure) {
            return Promise.reject(this.failure);
        }
        const messageId = this.nextMessageId++;
        return new Promise<LdapResult>((resolve, reject) => {
            this.pending = {messageId, resolve, reject};
            this.socket.write(ldapMessage(messageId, operation), (error) => {
                if (error) {
                    this.fail(error);
                }
            });
        });
    };

    close = () => {
        this.socket.end(ldapMessage(this.nextMessageId, encodeUnbindRequest()));
    };
}

const connect = (config: LdapConnectionConfig): Promise<LdapSession> => {
    return new Promise((resolve, reject) => {
        const socket = net.connect({host: config.host, port: config.port});
        socket.setTimeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const onTimeout = () => {
            socket.destroy();
            reject(new Error('the LDAP server did not accept the connection in time'));
        };
        socket.once('timeout', onTimeout);
        socket.once('error', reject);
        socket.once('connect', () => {
            socket.removeListener('error', reject);
            socket.removeListener('timeout', onTimeout);
            resolve(new LdapSession(socket));
        });
    });
};

const expectResult = (what: string, result: LdapResult, allowed: number[] = [SUCCESS]) => {
    if (!allowed.includes(result.resultCode)) {
        throw new Error(`${what} failed with LDAP result code ${result.resultCode}${result.diagnostic ? `: ${result.diagnostic}` : ''}`);
    }
};

const withAdminSession = async <T>(config: LdapConnectionConfig, run: (session: LdapSession) => Promise<T>): Promise<T> => {
    const session = await connect(config);
    try {
        expectResult('LDAP bind', await session.request(encodeBindRequest(config.bindDn, config.bindPassword)));
        return await run(session);
    } finally {
        session.close();
    }
};

const SAFE_USERNAME = /^[A-Za-z0-9._-]+$/;

// The username goes into a DN unescaped, so refuse anything that could change which entry the DN names.
const userDnOf = (username: string, baseDn: string): string => {
    if (!SAFE_USERNAME.test(username)) {
        throw new Error('userDnOf: an LDAP username may only hold letters, digits, dots, underscores and hyphens');
    }
    return `uid=${username},${baseDn}`;
};

const organizationalUnitOf = (baseDn: string): string => {
    const name = (/^ou=([^,]+),/i).exec(baseDn)?.[1];
    if (!name) {
        throw new Error('organizationalUnitOf: the base DN must start with an ou= entry the specs can create');
    }
    return name;
};

/**
 * @param prefix - start of the username
 * @param randomId - the unique part, e.g. from getRandomId()
 * @returns a directory user with a password the specs can sign in with
 */
export const generateLdapUser = (prefix: string, randomId: string): LdapUser => {
    const username = `${prefix}${randomId}`;
    return {
        username,
        password: `P${randomId}!Ldap1234`,
        email: `${username}@sample.mattermost.com`,
        firstName: `F${randomId}`,
        lastName: `L${randomId}`,
    };
};

/**
 * Adds the user to the directory under the base DN, creating that organizational unit first when it is
 * missing (the stack's OpenLDAP starts without it).
 * @param config - where the directory is and the admin to bind as
 * @param baseDn - the entry the users live under, e.g. "ou=e2etest,dc=mm,dc=test,dc=com"
 * @param user - the user to add
 */
export const createLdapUser = async (config: LdapConnectionConfig, baseDn: string, user: LdapUser) => {
    const userDn = userDnOf(user.username, baseDn);

    return withAdminSession(config, async (session) => {
        expectResult('LDAP add of the organizational unit', await session.request(encodeAddRequest(baseDn, {
            objectClass: ['organizationalUnit'],
            ou: [organizationalUnitOf(baseDn)],
        })), [SUCCESS, ENTRY_ALREADY_EXISTS]);
        expectResult('LDAP add of the user', await session.request(encodeAddRequest(userDn, {
            objectClass: ['inetOrgPerson'],
            cn: [user.firstName],
            sn: [user.lastName],
            uid: [user.username],
            mail: [user.email],
            userPassword: [user.password],
        })));
    });
};

/**
 * Removes the user from the directory; a user that is already gone is not an error.
 * @param config - where the directory is and the admin to bind as
 * @param baseDn - the entry the users live under
 * @param username - the uid of the user
 */
export const deleteLdapUser = async (config: LdapConnectionConfig, baseDn: string, username: string) => {
    const userDn = userDnOf(username, baseDn);

    return withAdminSession(config, async (session) => {
        expectResult('LDAP delete of the user', await session.request(encodeDeleteRequest(userDn)), [SUCCESS, NO_SUCH_OBJECT]);
    });
};

/**
 * Settings patch that points the server's AD/LDAP at the users these helpers create. The address of
 * the directory is set when the facts name a server (where the server itself reaches it, which is not
 * where the runner does), and left alone otherwise.
 * @param facts - the base DN, the admin to bind as, and optionally the server's address of the directory
 * @param overrides - settings to apply on top, e.g. a GuestFilter
 * @returns a config patch for LdapSettings
 */
export const ldapSettingsPatch = (facts: {baseDn: string; bindDn: string; bindPassword: string; server?: string; port?: number}, overrides: Record<string, unknown> = {}) => {
    return {
        LdapSettings: {
            Enable: true,
            ...(facts.server ? {LdapServer: facts.server, LdapPort: facts.port ?? DEFAULT_LDAP_PORT} : {}),
            BaseDN: facts.baseDn,
            BindUsername: facts.bindDn,
            BindPassword: facts.bindPassword,
            UserFilter: '(objectClass=inetOrgPerson)',
            GuestFilter: '',
            EnableAdminFilter: false,
            AdminFilter: '',
            IdAttribute: 'uid',
            LoginIdAttribute: 'uid',
            UsernameAttribute: 'uid',
            EmailAttribute: 'mail',
            FirstNameAttribute: 'cn',
            LastNameAttribute: 'sn',
            ...overrides,
        },
    };
};
