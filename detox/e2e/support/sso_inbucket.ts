// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import axios from 'axios';

// The stack's Inbucket (https://<mail host>) is behind HTTP Basic auth. This reads a mailbox over its REST
// API, the way the specs read an invite email. The credentials only go into the Authorization header and
// are never put into an error.

export type InbucketConfig = {
    url: string;
    username: string;
    password: string;
};

type MailboxEntry = {id: string; date?: string};
type MailMessage = {body?: {text?: string; html?: string}};

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_INTERVAL_MS = 1000;
const REQUEST_TIMEOUT_MS = 10000;

/**
 * @param env - the environment holding INBUCKET_URL, INBUCKET_USERNAME and INBUCKET_PASSWORD
 * @returns the config, or undefined when INBUCKET_URL is unset
 */
export const inbucketConfigFrom = (env: Record<string, string | undefined>): InbucketConfig | undefined => {
    if (!env.INBUCKET_URL) {
        return undefined;
    }
    return {url: env.INBUCKET_URL.replace(/\/+$/, ''), username: env.INBUCKET_USERNAME || 'inbucket', password: env.INBUCKET_PASSWORD || ''};
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const getJson = async <T>(config: InbucketConfig, path: string): Promise<T> => {
    try {
        const response = await axios.get<T>(`${config.url}${path}`, {
            auth: {username: config.username, password: config.password},
            timeout: REQUEST_TIMEOUT_MS,
        });
        return response.data;
    } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        throw new Error(`Inbucket request failed${status ? ` with HTTP ${status}` : ''}`);
    }
};

/**
 * Waits for a message in the mailbox and returns the newest one's text and HTML body together.
 * @param config - Inbucket's URL and Basic credentials
 * @param mailbox - the mailbox name, the part of the address before the @
 * @param options - how long to wait, and how often to look
 * @returns the body of the newest message
 */
export const waitForMailboxBody = async (config: InbucketConfig, mailbox: string, options: {timeoutMs?: number; intervalMs?: number} = {}): Promise<string> => {
    const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const name = encodeURIComponent(mailbox);
    for (;;) {
        try {
            // eslint-disable-next-line no-await-in-loop
            const entries = await getJson<MailboxEntry[]>(config, `/api/v1/mailbox/${name}`);
            const newest = [...entries].sort((a, b) => Date.parse(b.date ?? '') - Date.parse(a.date ?? ''))[0];
            if (newest) {
                // eslint-disable-next-line no-await-in-loop
                const message = await getJson<MailMessage>(config, `/api/v1/mailbox/${name}/${encodeURIComponent(newest.id)}`);
                return `${message.body?.text ?? ''}${message.body?.html ?? ''}`;
            }
        } catch (error) {
            // A failed read (a 5xx while Inbucket restarts, say) is retried until the deadline, not fatal.
            if (Date.now() >= deadline) {
                throw error;
            }
        }
        if (Date.now() >= deadline) {
            throw new Error(`no email reached the mailbox "${mailbox}" in time`);
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(options.intervalMs ?? DEFAULT_INTERVAL_MS);
    }
};
