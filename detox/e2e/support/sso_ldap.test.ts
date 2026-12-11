// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import net from 'node:net';
import {afterEach, describe, it} from 'node:test';

import {
    berTlv,
    createLdapUser,
    deleteLdapUser,
    encodeAddRequest,
    encodeBindRequest,
    encodeDeleteRequest,
    generateLdapUser,
    ldapMessage,
    ldapSettingsPatch,
    parseLdapResult,
    readTlv,
    wholeMessageLength,
    type LdapConnectionConfig,
} from './sso_ldap';

const BIND_REQUEST = 0x60;
const ADD_REQUEST = 0x68;
const DELETE_REQUEST = 0x4a;

// The server's answer for a request tag: the matching LDAPResult with a result code and diagnostic.
const answer = (messageId: number, requestTag: number, resultCode: number, diagnostic = '') => {
    const responseTag = {[BIND_REQUEST]: 0x61, [ADD_REQUEST]: 0x69, [DELETE_REQUEST]: 0x6b}[requestTag] ?? 0;
    return ldapMessage(messageId, berTlv(responseTag, Buffer.concat([
        berTlv(0x0a, Buffer.from([resultCode])),
        berTlv(0x04),
        berTlv(0x04, Buffer.from(diagnostic)),
    ])));
};

describe('LDAP request encoding', () => {
    it('should encode a simple bind the way the protocol defines it', () => {
        assert.equal(
            ldapMessage(1, encodeBindRequest('cn=a', 'b')).toString('hex'),
            '3011020101600c0201030404636e3d61800162',
        );
    });

    it('should encode an add with its attributes and a delete with the bare DN', () => {
        const add = encodeAddRequest('uid=u,ou=x', {uid: ['u'], mail: ['u@example.com']});
        assert.equal(add[0], ADD_REQUEST);
        assert.ok(add.includes(Buffer.from('uid=u,ou=x')));
        assert.ok(add.includes(Buffer.from('u@example.com')));
        assert.equal(encodeDeleteRequest('uid=u,ou=x').toString('hex'), '4a0a' + Buffer.from('uid=u,ou=x').toString('hex'));
    });

    it('should use the long length form for content of 128 bytes or more', () => {
        const element = berTlv(0x04, Buffer.alloc(300));
        assert.deepEqual([...element.subarray(0, 4)], [0x04, 0x82, 0x01, 0x2c]);
        assert.deepEqual(readTlv(element), {tag: 0x04, start: 4, end: 304});
    });
});

describe('LDAP response parsing', () => {
    it('should read the result code and the diagnostic of an answer', () => {
        const result = parseLdapResult(answer(2, ADD_REQUEST, 68, 'exists'));
        assert.deepEqual(result, {messageId: 2, opTag: 0x69, resultCode: 68, diagnostic: 'exists'});
    });

    it('should report a message as whole only when every byte has arrived', () => {
        const message = answer(1, BIND_REQUEST, 0);
        assert.equal(wholeMessageLength(message.subarray(0, message.length - 1)), undefined);
        assert.equal(wholeMessageLength(Buffer.concat([message, Buffer.from([0x30])])), message.length);
    });
});

describe('directory users', () => {
    const servers: net.Server[] = [];

    // A directory that records the request tags and the DNs it is asked about and answers with the given codes.
    const startDirectory = async (codes: Record<number, number>) => {
        const seen: Array<{tag: number; text: string}> = [];
        const server = net.createServer((socket) => {
            socket.on('data', (data) => {
                const outer = readTlv(data);
                const id = outer && readTlv(data, outer.start);
                const operation = id && readTlv(data, id.end);
                if (!outer || !id || !operation || operation.tag === 0x42) {
                    return;
                }
                seen.push({tag: operation.tag, text: data.subarray(operation.start, operation.end).toString('latin1')});
                socket.write(answer(data[id.start] ?? 0, operation.tag, codes[operation.tag] ?? 0));
            });
        });
        servers.push(server);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const config: LdapConnectionConfig = {host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, bindDn: 'cn=admin', bindPassword: 'pw', timeoutMs: 2000};
        return {config, seen};
    };

    afterEach(async () => {
        await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => {
            server.close(resolve);
        })));
    });

    it('should bind, create the organizational unit and add the user', async () => {
        const {config, seen} = await startDirectory({});
        const user = generateLdapUser('ldapuser', 'abc123');

        await createLdapUser(config, 'ou=e2etest,dc=mm,dc=test,dc=com', user);

        assert.deepEqual(seen.map(({tag}) => tag), [BIND_REQUEST, ADD_REQUEST, ADD_REQUEST]);
        assert.ok(seen[1]?.text.includes('ou=e2etest,dc=mm,dc=test,dc=com'));
        assert.ok(seen[2]?.text.includes('uid=ldapuserabc123,ou=e2etest'));
    });

    it('should accept an organizational unit that already exists but not a user that does', async () => {
        const {config} = await startDirectory({[ADD_REQUEST]: 68});

        await assert.rejects(
            createLdapUser(config, 'ou=e2etest,dc=mm,dc=test,dc=com', generateLdapUser('u', 'x')),
            /LDAP add of the user failed with LDAP result code 68/,
        );
    });

    it('should fail on a refused bind without naming the password', async () => {
        const {config} = await startDirectory({[BIND_REQUEST]: 49});

        await assert.rejects(
            deleteLdapUser(config, 'ou=e2etest,dc=mm,dc=test,dc=com', 'gone'),
            (error: Error) => error.message === 'LDAP bind failed with LDAP result code 49' && !error.message.includes('pw'),
        );
    });

    it('should not fail when the user to delete is already gone', async () => {
        const {config, seen} = await startDirectory({[DELETE_REQUEST]: 32});

        await deleteLdapUser(config, 'ou=e2etest,dc=mm,dc=test,dc=com', 'gone');

        assert.deepEqual(seen.map(({tag}) => tag), [BIND_REQUEST, DELETE_REQUEST]);
    });
});

describe('directory user safety', () => {
    const config: LdapConnectionConfig = {host: '127.0.0.1', port: 1, bindDn: 'cn=admin', bindPassword: 'pw', timeoutMs: 500};

    it('should refuse a username that could change the DN before it connects', async () => {
        const unsafe = {...generateLdapUser('u', 'x'), username: 'a,ou=admins'};
        await assert.rejects(createLdapUser(config, 'ou=e2etest,dc=x', unsafe), /userDnOf: an LDAP username may only hold/);
        await assert.rejects(deleteLdapUser(config, 'ou=e2etest,dc=x', 'a+b'), /userDnOf: an LDAP username may only hold/);
    });

    it('should ignore an answer with another message id and settle on the right one', async () => {
        const server = net.createServer((socket) => {
            socket.on('data', (data) => {
                const outer = readTlv(data);
                const id = outer && readTlv(data, outer.start);
                const operation = id && readTlv(data, id.end);
                if (!id || !operation || operation.tag === 0x42) {
                    return;
                }
                socket.write(Buffer.concat([answer(0, operation.tag, 1), answer(data[id.start] ?? 0, operation.tag, 0)]));
            });
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        try {
            await deleteLdapUser({...config, port: (server.address() as net.AddressInfo).port, timeoutMs: 2000}, 'ou=e2etest,dc=x', 'gone');
        } finally {
            await new Promise((resolve) => {
                server.close(resolve);
            });
        }
    });

    it('should give up when the connection is not accepted in time', async () => {
        // A server that never reads is not enough to stall a connect, so this uses an address that drops packets
        await assert.rejects(
            deleteLdapUser({host: '10.255.255.1', port: 389, bindDn: 'cn=admin', bindPassword: 'pw', timeoutMs: 300}, 'ou=e2etest,dc=x', 'gone'),
            /did not accept the connection in time|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|EADDRNOTAVAIL/,
        );
    });

    it('should reject the pending request when the server sends an unreadable answer', async () => {
        const server = net.createServer((socket) => {
            socket.on('data', () => socket.write(Buffer.from([0x30, 0x02, 0x02, 0x01])));
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        try {
            await assert.rejects(
                deleteLdapUser({...config, port: (server.address() as net.AddressInfo).port}, 'ou=e2etest,dc=x', 'gone'),
                /parseLdapResult: not an LDAP response/,
            );
        } finally {
            await new Promise((resolve) => {
                server.close(resolve);
            });
        }
    });
});

describe('ldapSettingsPatch', () => {
    it('should point the server at the users the helpers create and leave the address to the stack', () => {
        const {LdapSettings} = ldapSettingsPatch({baseDn: 'ou=e2etest,dc=x', bindDn: 'cn=admin,dc=x', bindPassword: 'pw'}, {GuestFilter: '(uid=g)'});
        assert.equal('LdapServer' in LdapSettings, false);
        assert.equal('LdapPort' in LdapSettings, false);
        assert.equal(LdapSettings.BaseDN, 'ou=e2etest,dc=x');
        assert.equal(LdapSettings.IdAttribute, 'uid');
        assert.equal(LdapSettings.GuestFilter, '(uid=g)');
    });

    it('should point the server at the directory when the facts name where it reaches it', () => {
        const {LdapSettings} = ldapSettingsPatch({baseDn: 'ou=e2etest,dc=x', bindDn: 'cn=admin,dc=x', bindPassword: 'pw', server: 'openldap', port: 389});
        assert.equal(LdapSettings.LdapServer, 'openldap');
        assert.equal(LdapSettings.LdapPort, 389);
        assert.equal(LdapSettings.UserFilter, '(objectClass=inetOrgPerson)');
        assert.equal(LdapSettings.EmailAttribute, 'mail');
    });

    it('should give each generated user a unique name, email and password', () => {
        const user = generateLdapUser('ldapadmin', 'k9x2');
        assert.deepEqual([user.username, user.email], ['ldapadmink9x2', 'ldapadmink9x2@sample.mattermost.com']);
        assert.notEqual(user.password, generateLdapUser('ldapadmin', 'zzzz').password);
    });
});
