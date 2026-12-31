// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {BehaviorSubject, type Observable} from 'rxjs';
import {distinctUntilChanged} from 'rxjs/operators';

import {DmGmAction, type DmGmActionName} from '@constants/access_control';

import {RENDER_PERMISSIONS_TTL_MS} from './render_permissions_store';

export type DmGmAccessEntry = {
    decisions: Record<string, RenderPermissionDecision>;

    // Past its time to live, or taken before a change that may flip it. Still read until replaced.
    expired?: boolean;
};

// Whether the user may perform a direct and group message action: in all of them, in none, or per
// conversation because a rule reads the other people in it.
export const DmGmScope = {
    Allowed: 'allowed',
    Denied: 'denied',
    PerConversation: 'per_conversation',
} as const;
// eslint-disable-next-line @typescript-eslint/no-redeclare -- TypeScript supports same-name type/value pairs as enum alternative
export type DmGmScope = typeof DmGmScope[keyof typeof DmGmScope];

/**
 * The scope a session answer settles for an action, if any. A deny carrying a reason is a fail-closed
 * evaluation error, which says nothing about the policy, so it is not taken as a denial.
 */
export const getDmGmScope = (entry: DmGmAccessEntry | undefined, action: DmGmActionName): DmGmScope | undefined => {
    const decision = entry?.decisions[action];
    if (!decision?.evaluated || decision.reason) {
        return undefined;
    }
    if (decision.depends_on_other_users) {
        return DmGmScope.PerConversation;
    }
    return decision.allowed ? DmGmScope.Allowed : DmGmScope.Denied;
};

export const getDmGmReadScope = (entry?: DmGmAccessEntry) => getDmGmScope(entry, DmGmAction.ReadAccess);

// Identifies one request, so an answer can be matched to the claim it was sent under.
export type FetchClaim = object;

// How many decisions about particular people are kept per server, the least recently read dropped first.
export const DM_GM_RECIPIENT_CACHE_SIZE = 50;

type RecipientEntry = {
    decisions: Record<string, RenderPermissionDecision>;
    expiresAt: number;
};

/**
 * The key a decision about particular people is kept under: their ids, sorted, so any order of the same
 * people shares it.
 */
export const getRecipientKey = (userIds: string[]) => [...userIds].sort().join(',');

/**
 * The session's direct and group message decisions, one entry per server: what applies to every
 * conversation, or that a conversation decides for itself.
 */
class DmGmAccessStoreSingleton {
    private entries: {[serverUrl: string]: BehaviorSubject<DmGmAccessEntry | undefined>} = {};
    private expiries: {[serverUrl: string]: ReturnType<typeof setTimeout>} = {};
    private claims: {[serverUrl: string]: FetchClaim} = {};

    // Decisions taken with a context naming the other people, kept in least recently read order.
    private recipients: {[serverUrl: string]: Map<string, RecipientEntry>} = {};
    private recipientRequests: {[serverUrl: string]: Map<string, Promise<Record<string, RenderPermissionDecision> | undefined>>} = {};

    // The read scope the stored conversations were last brought in line with. An answer fetched without
    // being acted on leaves it unchanged.
    private appliedReadScopes: {[serverUrl: string]: DmGmScope | undefined} = {};

    // Bumped whenever the decisions may have changed, so an answer to an older request is not kept.
    private generations: {[serverUrl: string]: number} = {};

    private getSubject = (serverUrl: string) => {
        if (!this.entries[serverUrl]) {
            this.entries[serverUrl] = new BehaviorSubject<DmGmAccessEntry | undefined>(undefined);
        }
        return this.entries[serverUrl];
    };

    private clearExpiry = (serverUrl: string) => {
        clearTimeout(this.expiries[serverUrl]);
        delete this.expiries[serverUrl];
    };

    observeEntry = (serverUrl: string): Observable<DmGmAccessEntry | undefined> => {
        return this.getSubject(serverUrl).pipe(distinctUntilChanged());
    };

    getEntry = (serverUrl: string) => {
        return this.entries[serverUrl]?.value;
    };

    /**
     * Claims the request slot for a server. Undefined while a request is already in flight, so concurrent
     * triggers share one request.
     */
    startFetch = (serverUrl: string): FetchClaim | undefined => {
        if (this.claims[serverUrl]) {
            return undefined;
        }
        const claim = {};
        this.claims[serverUrl] = claim;
        return claim;
    };

    /**
     * Whether this claim still holds the slot: not released, and not revoked by a change.
     */
    holdsClaim = (serverUrl: string, claim: FetchClaim) => {
        return this.claims[serverUrl] === claim;
    };

    /**
     * Releases the slot and stores the answer, unless the claim was revoked while the request was in
     * flight (a policy or network change, or the server being removed). Returns whether it was kept.
     */
    finishFetch = (serverUrl: string, claim: FetchClaim, entry?: DmGmAccessEntry) => {
        if (this.claims[serverUrl] !== claim) {
            return false;
        }
        delete this.claims[serverUrl];
        if (entry) {
            this.clearExpiry(serverUrl);
            this.getSubject(serverUrl).next(entry);
            this.expiries[serverUrl] = setTimeout(() => this.expireServer(serverUrl), RENDER_PERMISSIONS_TTL_MS);
        }
        return true;
    };

    getGeneration = (serverUrl: string) => {
        return this.generations[serverUrl] ?? 0;
    };

    getAppliedReadScope = (serverUrl: string) => {
        return this.appliedReadScopes[serverUrl];
    };

    setAppliedReadScope = (serverUrl: string, scope: DmGmScope) => {
        this.appliedReadScopes[serverUrl] = scope;
    };

    /**
     * Republishes the current answer after conversations were restored, so whoever settled a check on
     * the conversations stored before (a start check) checks again.
     */
    notifyConversationsRestored = (serverUrl: string) => {
        const subject = this.entries[serverUrl];
        if (subject?.value) {
            subject.next({...subject.value});
        }
    };

    /**
     * The decisions about these people, while within their time to live. Reading them makes them the
     * most recently used.
     */
    getRecipientDecisions = (serverUrl: string, key: string): Record<string, RenderPermissionDecision> | undefined => {
        const cache = this.recipients[serverUrl];
        const entry = cache?.get(key);
        if (!entry) {
            return undefined;
        }
        cache.delete(key);
        if (entry.expiresAt <= Date.now()) {
            return undefined;
        }
        cache.set(key, entry);
        return entry.decisions;
    };

    /**
     * Keeps the decisions about these people, unless the decisions may have changed since the request
     * was sent (generation). Returns whether they were kept.
     */
    setRecipientDecisions = (serverUrl: string, key: string, decisions: Record<string, RenderPermissionDecision>, generation: number) => {
        if (generation !== this.getGeneration(serverUrl)) {
            return false;
        }
        if (!this.recipients[serverUrl]) {
            this.recipients[serverUrl] = new Map();
        }
        const cache = this.recipients[serverUrl];
        cache.delete(key);
        cache.set(key, {decisions, expiresAt: Date.now() + RENDER_PERMISSIONS_TTL_MS});
        while (cache.size > DM_GM_RECIPIENT_CACHE_SIZE) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) {
                break;
            }
            cache.delete(oldest);
        }
        return true;
    };

    /**
     * The request in flight for these people, so concurrent checks share it.
     */
    getRecipientRequest = (serverUrl: string, key: string) => {
        return this.recipientRequests[serverUrl]?.get(key);
    };

    /**
     * Tracks a request for these people until it settles.
     */
    trackRecipientRequest = (serverUrl: string, key: string, request: Promise<Record<string, RenderPermissionDecision> | undefined>) => {
        if (!this.recipientRequests[serverUrl]) {
            this.recipientRequests[serverUrl] = new Map();
        }
        const requests = this.recipientRequests[serverUrl];
        requests.set(key, request);
        const release = () => {
            if (this.recipientRequests[serverUrl]?.get(key) === request) {
                requests.delete(key);
            }
        };
        request.then(release, release);
    };

    private dropRecipients = (serverUrl: string) => {
        this.generations[serverUrl] = this.getGeneration(serverUrl) + 1;
        delete this.recipients[serverUrl];
        delete this.recipientRequests[serverUrl];
    };

    /**
     * Marks the answer due for revalidation and revokes a request in flight, which was evaluated before
     * the change. The session decisions stay readable until the next answer replaces them; the decisions
     * about particular people are dropped. Published on every change, even when the answer was already
     * due, so whoever settled a check on it checks again.
     */
    expireServer = (serverUrl: string) => {
        this.clearExpiry(serverUrl);
        delete this.claims[serverUrl];

        // The decisions about particular people are cheap to ask again, and may be wrong now.
        this.dropRecipients(serverUrl);

        const subject = this.entries[serverUrl];
        if (subject?.value) {
            subject.next({...subject.value, expired: true});
        }
    };

    removeServer = (serverUrl: string) => {
        this.clearExpiry(serverUrl);
        delete this.claims[serverUrl];
        delete this.appliedReadScopes[serverUrl];
        this.dropRecipients(serverUrl);

        // Emptied before it is dropped, so a subscriber still attached stops trusting its entry.
        const subject = this.entries[serverUrl];
        delete this.entries[serverUrl];
        subject?.next(undefined);
    };
}

const DmGmAccessStore = new DmGmAccessStoreSingleton();
export default DmGmAccessStore;
