// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DmGmAction} from '@constants/access_control';
import {advanceTimers} from '@test/timer_helpers';

import {DM_GM_RECIPIENT_CACHE_SIZE, DmGmScope, getDmGmReadScope, getRecipientKey, type DmGmAccessEntry} from './dm_gm_access_store';
import {RENDER_PERMISSIONS_TTL_MS} from './render_permissions_store';

const serverUrl = 'https://server.test';
const otherServerUrl = 'https://other.test';

const readEntry = (decision: RenderPermissionDecision): DmGmAccessEntry => ({
    decisions: {[DmGmAction.ReadAccess]: decision},
});

describe('getDmGmReadScope', () => {
    it.each([
        ['no entry', undefined, undefined],
        ['an unevaluated decision', readEntry({allowed: false, evaluated: false}), undefined],
        ['a fail-closed evaluation error', readEntry({allowed: false, evaluated: true, reason: 'restricted_by_policy'}), undefined],
        ['a decision that depends on the other people', readEntry({allowed: true, evaluated: true, depends_on_other_users: true}), DmGmScope.PerConversation],
        ['an allow', readEntry({allowed: true, evaluated: true}), DmGmScope.Allowed],
        ['a deny', readEntry({allowed: false, evaluated: true}), DmGmScope.Denied],
    ])('should map %s', (_, entry, expected) => {
        expect(getDmGmReadScope(entry)).toBe(expected);
    });
});

describe('DmGmAccessStore', () => {
    let DmGmAccessStore: typeof import('./dm_gm_access_store').default;
    const entry = readEntry({allowed: false, evaluated: true});

    beforeEach(() => {
        jest.useFakeTimers({doNotFake: ['nextTick']});
        jest.resetModules();
        DmGmAccessStore = require('./dm_gm_access_store').default;
    });

    afterEach(() => {
        DmGmAccessStore.removeServer(serverUrl);
        DmGmAccessStore.removeServer(otherServerUrl);
        jest.useRealTimers();
    });

    it('should let one request in flight at a time per server', () => {
        const claim = DmGmAccessStore.startFetch(serverUrl) as object;

        expect(DmGmAccessStore.startFetch(serverUrl)).toBeUndefined();
        expect(DmGmAccessStore.startFetch(otherServerUrl)).toBeDefined();

        expect(DmGmAccessStore.finishFetch(serverUrl, claim)).toBe(true);
        expect(DmGmAccessStore.getEntry(serverUrl)).toBeUndefined();
        expect(DmGmAccessStore.startFetch(serverUrl)).toBeDefined();
    });

    it('should store an answer and mark it expired once its time to live has passed', async () => {
        const claim = DmGmAccessStore.startFetch(serverUrl) as object;
        DmGmAccessStore.finishFetch(serverUrl, claim, entry);

        expect(DmGmAccessStore.getEntry(serverUrl)).toBe(entry);

        await advanceTimers(RENDER_PERMISSIONS_TTL_MS);

        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({...entry, expired: true});
    });

    it('should drop an answer whose request was in flight when the server expired', () => {
        const first = DmGmAccessStore.startFetch(serverUrl) as object;
        DmGmAccessStore.finishFetch(serverUrl, first, entry);
        const second = DmGmAccessStore.startFetch(serverUrl) as object;

        DmGmAccessStore.expireServer(serverUrl);

        expect(DmGmAccessStore.finishFetch(serverUrl, second, readEntry({allowed: true, evaluated: true}))).toBe(false);
        expect(DmGmAccessStore.getEntry(serverUrl)).toEqual({...entry, expired: true});
    });

    it('should publish every expiry, even of an answer already due', () => {
        const emitted: Array<DmGmAccessEntry | undefined> = [];
        const claim = DmGmAccessStore.startFetch(serverUrl) as object;
        DmGmAccessStore.finishFetch(serverUrl, claim, entry);
        const subscription = DmGmAccessStore.observeEntry(serverUrl).subscribe((e) => emitted.push(e));

        DmGmAccessStore.expireServer(serverUrl);
        DmGmAccessStore.expireServer(serverUrl);
        subscription.unsubscribe();

        expect(emitted).toEqual([entry, {...entry, expired: true}, {...entry, expired: true}]);
        expect(emitted[1]).not.toBe(emitted[2]);
    });

    it('should hold a claim only until it is released or revoked', () => {
        const first = DmGmAccessStore.startFetch(serverUrl) as object;
        expect(DmGmAccessStore.holdsClaim(serverUrl, first)).toBe(true);

        DmGmAccessStore.expireServer(serverUrl);
        expect(DmGmAccessStore.holdsClaim(serverUrl, first)).toBe(false);

        const second = DmGmAccessStore.startFetch(serverUrl) as object;
        DmGmAccessStore.finishFetch(serverUrl, second);
        expect(DmGmAccessStore.holdsClaim(serverUrl, second)).toBe(false);
    });

    it('should republish the answer when conversations are restored', () => {
        const emitted: Array<DmGmAccessEntry | undefined> = [];
        const claim = DmGmAccessStore.startFetch(serverUrl) as object;
        DmGmAccessStore.finishFetch(serverUrl, claim, entry);
        const subscription = DmGmAccessStore.observeEntry(serverUrl).subscribe((e) => emitted.push(e));

        DmGmAccessStore.notifyConversationsRestored(serverUrl);
        subscription.unsubscribe();

        expect(emitted).toEqual([entry, entry]);
        expect(emitted[1]).not.toBe(entry);
    });

    it('should forget the applied read scope when the server is removed', () => {
        DmGmAccessStore.setAppliedReadScope(serverUrl, DmGmScope.Allowed);
        expect(DmGmAccessStore.getAppliedReadScope(serverUrl)).toBe(DmGmScope.Allowed);

        DmGmAccessStore.removeServer(serverUrl);

        expect(DmGmAccessStore.getAppliedReadScope(serverUrl)).toBeUndefined();
    });

    it('should empty the entry for its observers when the server is removed', () => {
        const emitted: Array<DmGmAccessEntry | undefined> = [];
        const subscription = DmGmAccessStore.observeEntry(serverUrl).subscribe((e) => emitted.push(e));
        const claim = DmGmAccessStore.startFetch(serverUrl) as object;
        DmGmAccessStore.finishFetch(serverUrl, claim, entry);

        DmGmAccessStore.removeServer(serverUrl);
        subscription.unsubscribe();

        expect(emitted).toEqual([undefined, entry, undefined]);
        expect(DmGmAccessStore.getEntry(serverUrl)).toBeUndefined();
    });

    describe('decisions about particular people', () => {
        const denied: Record<string, RenderPermissionDecision> = {[DmGmAction.Start]: {allowed: false, evaluated: true}};

        it('should key the same people in any order alike', () => {
            expect(getRecipientKey(['b', 'a'])).toBe(getRecipientKey(['a', 'b']));
        });

        it('should keep the decisions until its time to live has passed', async () => {
            const generation = DmGmAccessStore.getGeneration(serverUrl);
            expect(DmGmAccessStore.setRecipientDecisions(serverUrl, 'a,b', denied, generation)).toBe(true);
            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'a,b')).toBe(denied);
            expect(DmGmAccessStore.getRecipientDecisions(otherServerUrl, 'a,b')).toBeUndefined();

            await advanceTimers(RENDER_PERMISSIONS_TTL_MS);

            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'a,b')).toBeUndefined();
        });

        it('should drop the least recently read decision beyond the cache size', () => {
            const generation = DmGmAccessStore.getGeneration(serverUrl);
            for (let i = 0; i < DM_GM_RECIPIENT_CACHE_SIZE; i++) {
                DmGmAccessStore.setRecipientDecisions(serverUrl, `user${i}`, denied, generation);
            }

            // Reading the oldest keeps it; the next oldest goes instead.
            DmGmAccessStore.getRecipientDecisions(serverUrl, 'user0');
            DmGmAccessStore.setRecipientDecisions(serverUrl, 'extra', denied, generation);

            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'user0')).toBe(denied);
            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'user1')).toBeUndefined();
            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'extra')).toBe(denied);
        });

        it('should drop the decisions and the requests in flight when the server expires, and not keep their answers', () => {
            const generation = DmGmAccessStore.getGeneration(serverUrl);
            DmGmAccessStore.setRecipientDecisions(serverUrl, 'a', denied, generation);
            DmGmAccessStore.trackRecipientRequest(serverUrl, 'b', new Promise(() => undefined));

            DmGmAccessStore.expireServer(serverUrl);

            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'a')).toBeUndefined();
            expect(DmGmAccessStore.getRecipientRequest(serverUrl, 'b')).toBeUndefined();
            expect(DmGmAccessStore.setRecipientDecisions(serverUrl, 'b', denied, generation)).toBe(false);
            expect(DmGmAccessStore.getRecipientDecisions(serverUrl, 'b')).toBeUndefined();
        });

        it('should share a request in flight until it settles', async () => {
            let resolve: (d: Record<string, RenderPermissionDecision>) => void = () => undefined;
            const request = new Promise<Record<string, RenderPermissionDecision>>((r) => {
                resolve = r;
            });
            DmGmAccessStore.trackRecipientRequest(serverUrl, 'a', request);

            expect(DmGmAccessStore.getRecipientRequest(serverUrl, 'a')).toBe(request);

            resolve(denied);
            await request;
            await Promise.resolve();

            expect(DmGmAccessStore.getRecipientRequest(serverUrl, 'a')).toBeUndefined();
        });
    });
});
