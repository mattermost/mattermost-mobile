// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import ClientError from '@client/rest/error';

import clientAgents from './rest';

const POST_ID = 'a1b2c3d4e5f6g7h8i9j0k1l2m3';
const OTHER_POST_ID = 'b1c2d3e4f5g6h7i8j9k0l1m2n3';
const THIRD_POST_ID = 'c1d2e3f4g5h6i7j8k9l0m1n2o3';
const CONV_ID = 'd1e2f3g4h5i6j7k8l9m0n1o2p3';
const CHANNEL_ID = 'e1f2g3h4i5j6k7l8m9n0o1p2q3';

const INVALID_IDS: unknown[] = [
    '../x',
    '%2e%2e/x',
    '%252e%252e%252fx',
    'a?b',
    'a#b',
    'a/b',
    'a\\b',
    '',
    'post-123',
    'a'.repeat(25),
    'a'.repeat(27),
    'A'.repeat(26),
    `${'a'.repeat(25)}A`,
    `${POST_ID}/../x`,
    `../${POST_ID}`,
    `${POST_ID}\n`,
    `${'a'.repeat(25)}\u0430`,
    null,
    undefined,
    [POST_ID],
    {toString: () => POST_ID},
];

describe('ClientAgents', () => {
    const mockDoFetch = jest.fn();

    const BaseClass = class {
        apiClient = {baseUrl: 'https://test.mattermost.com'};
        doFetch = mockDoFetch;
    };
    const Client = clientAgents(BaseClass);
    const client = new Client();

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('getAgentsRoute', () => {
        it('should return the correct route', () => {
            expect(client.getAgentsRoute()).toBe('/plugins/mattermost-ai');
        });
    });

    describe('getAIBots', () => {
        it('should make correct API call', async () => {
            await client.getAIBots();
            expect(mockDoFetch).toHaveBeenCalledWith(
                '/plugins/mattermost-ai/ai_bots',
                {method: 'get'},
            );
        });
    });

    describe('getAIThreads', () => {
        it('should make correct API call', async () => {
            await client.getAIThreads();
            expect(mockDoFetch).toHaveBeenCalledWith(
                '/plugins/mattermost-ai/ai_threads',
                {method: 'get'},
            );
        });
    });

    describe('stopGeneration', () => {
        it('should make correct API call', async () => {
            await client.stopGeneration(POST_ID);
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${POST_ID}/stop`,
                {method: 'post'},
            );
        });
    });

    describe('regenerateResponse', () => {
        it('should make correct API call', async () => {
            await client.regenerateResponse(OTHER_POST_ID);
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${OTHER_POST_ID}/regenerate`,
                {method: 'post'},
            );
        });
    });

    describe('submitToolApproval', () => {
        it('should make correct API call with accepted tool IDs', async () => {
            const acceptedToolIds = ['tool-1', 'tool-2'];
            await client.submitToolApproval(THIRD_POST_ID, acceptedToolIds);
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${THIRD_POST_ID}/tool_call`,
                {
                    method: 'post',
                    body: {accepted_tool_ids: acceptedToolIds},
                },
            );
        });

        it('should include tool_answers in the body when answers are provided', async () => {
            const toolAnswers = {
                'tool-1': {selected: ['Option A'], custom: 'my own idea'},
                'tool-2': {selected: ['Option B']},
            };
            await client.submitToolApproval(THIRD_POST_ID, ['tool-1', 'tool-2'], toolAnswers);
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${THIRD_POST_ID}/tool_call`,
                {
                    method: 'post',
                    body: {
                        accepted_tool_ids: ['tool-1', 'tool-2'],
                        tool_answers: toolAnswers,
                    },
                },
            );
        });

        it('should omit the tool_answers key when no answers are provided', async () => {
            await client.submitToolApproval(THIRD_POST_ID, ['tool-1']);
            const body = mockDoFetch.mock.calls[0][1].body;
            expect('tool_answers' in body).toBe(false);
        });

        it('should make correct API call with empty tool IDs', async () => {
            await client.submitToolApproval(THIRD_POST_ID, []);
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${THIRD_POST_ID}/tool_call`,
                {
                    method: 'post',
                    body: {accepted_tool_ids: []},
                },
            );
        });
    });

    describe('getConversation', () => {
        it('should make correct API call', async () => {
            await client.getConversation(CONV_ID);
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/conversations/${CONV_ID}`,
                {method: 'get'},
            );
        });
    });

    describe('doLoopInAgent', () => {
        it('should make correct API call with the bot username in the query', async () => {
            await client.doLoopInAgent(POST_ID, 'ai-bot');
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${POST_ID}/loop_in_agent?botUsername=ai-bot`,
                {method: 'post'},
            );
        });

        it('should percent-encode a bot username that needs encoding', async () => {
            await client.doLoopInAgent(POST_ID, 'my bot');
            expect(mockDoFetch).toHaveBeenCalledWith(
                `/plugins/mattermost-ai/post/${POST_ID}/loop_in_agent?botUsername=my%20bot`,
                {method: 'post'},
            );
        });
    });

    describe('additional id-based routes', () => {
        it.each([
            [
                'doChannelAnalysis',
                () => client.doChannelAnalysis(CHANNEL_ID, 'summarize', 'ai-bot'),
                `/plugins/mattermost-ai/channel/${CHANNEL_ID}/analyze?botUsername=ai-bot`,
                {
                    method: 'post',
                    body: {
                        analysis_type: 'summarize',
                        since: undefined,
                        until: undefined,
                        days: undefined,
                        prompt: undefined,
                        unreads_only: undefined,
                    },
                },
            ],
            [
                'getToolCallPrivate',
                () => client.getToolCallPrivate(POST_ID),
                `/plugins/mattermost-ai/post/${POST_ID}/tool_call_private`,
                {method: 'get'},
            ],
            [
                'getToolResultPrivate',
                () => client.getToolResultPrivate(POST_ID),
                `/plugins/mattermost-ai/post/${POST_ID}/tool_result_private`,
                {method: 'get'},
            ],
            [
                'submitToolResult',
                () => client.submitToolResult(POST_ID, ['tool-1']),
                `/plugins/mattermost-ai/post/${POST_ID}/tool_result`,
                {method: 'post', body: {accepted_tool_ids: ['tool-1']}},
            ],
        ])('should build the expected route for %s with a valid 26-char id', async (_name, invoke, expectedUrl, expectedOptions) => {
            await invoke();
            expect(mockDoFetch).toHaveBeenCalledWith(expectedUrl, expectedOptions);
        });
    });

    describe('route identifier handling', () => {
        const idRoutes: Array<[string, (id: string) => Promise<unknown>]> = [
            ['doLoopInAgent', (id) => client.doLoopInAgent(id, 'ai-bot')],
            ['getConversation', (id) => client.getConversation(id)],
            ['stopGeneration', (id) => client.stopGeneration(id)],
            ['regenerateResponse', (id) => client.regenerateResponse(id)],
            ['doChannelAnalysis', (id) => client.doChannelAnalysis(id, 'summarize', 'ai-bot')],
            ['submitToolApproval', (id) => client.submitToolApproval(id, ['tool-1'])],
            ['getToolCallPrivate', (id) => client.getToolCallPrivate(id)],
            ['getToolResultPrivate', (id) => client.getToolResultPrivate(id)],
            ['submitToolResult', (id) => client.submitToolResult(id, ['tool-1'])],
        ];

        describe.each(idRoutes)('%s', (_name, invoke) => {
            it.each(INVALID_IDS)('should throw ClientError for invalid id %p without calling doFetch', async (invalidId) => {
                await expect(invoke(invalidId as string)).rejects.toMatchObject({
                    url: '/plugins/mattermost-ai',
                });
                await expect(invoke(invalidId as string)).rejects.toThrow(ClientError);
                expect(mockDoFetch).not.toHaveBeenCalled();
            });
        });
    });
});
