// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    AgentsPlugin,
    Setup,
} from '@support/server_api';
import client from '@support/server_api/client';
import {getResponseFromError} from '@support/server_api/common';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {getRandomId, timeouts, wait} from '@support/utils';
import {waitFor} from 'detox';

// ****************************************************************
// Agent post helpers
// ****************************************************************

const ToolCallStatus = {
    Pending: 0,
    Accepted: 1,
    Rejected: 2,
    Error: 3,
    Success: 4,
} as const;

interface ToolCallData {
    id: string;
    name: string;
    description: string;
    arguments: Record<string, unknown>;
    result?: string;
    status: number;
}

/**
 * Generate a tool call object for test data.
 */
const makeToolCall = (overrides: Partial<ToolCallData> = {}): ToolCallData => ({
    id: `tc_${getRandomId(6)}`,
    name: 'search_documents',
    description: 'Search for documents in the knowledge base',
    arguments: {query: 'quarterly report'},
    status: ToolCallStatus.Pending,
    ...overrides,
});

/** Tool cards sit in a nested post scroll; toBeVisible fails on a present node (CI 31915934950). */
const waitForToolElement = async (testID: string) => {
    await waitFor(element(by.id(testID))).toExist().withTimeout(timeouts.TEN_SEC);
};

/**
 * Create an agent post with tool calls via the REST API.
 * Posts are created with type 'custom_llmbot' so the mobile app renders them as AgentPost.
 */
const apiCreateAgentPost = async (
    baseUrl: string,
    {channelId, requesterUserId, toolCalls, message = '', extraProps = {}}: {
        channelId: string;
        requesterUserId: string;
        toolCalls: ToolCallData[];
        message?: string;
        extraProps?: Record<string, unknown>;
    },
): Promise<any> => {
    try {
        const response = await client.post(`${baseUrl}/api/v4/posts`, {
            channel_id: channelId,
            message,
            type: 'custom_llmbot',
            props: {
                llm_requester_user_id: requesterUserId,
                pending_tool_call: JSON.stringify(toolCalls),
                ...extraProps,
            },
        });
        return {post: response.data};
    } catch (err) {
        return getResponseFromError(err);
    }
};

// ****************************************************************
// Tests
// ****************************************************************

describe('Agents - Tool Calls in Channels', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testUser: any;
    let didLogin = false;

    beforeAll(async () => {
        if (!await Setup.ensureAgentsPlugin(siteOneUrl)) {
            // eslint-disable-next-line no-console
            console.warn(`Agents plugin (${AgentsPlugin.id}) is not active — skipping suite`);
            return;
        }

        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testUser = user;

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(user);
        didLogin = true;

        // # Wait for WebSocket to connect and agents status to be fetched
        await wait(timeouts.TEN_SEC);
    });

    beforeEach(async () => {
        if (!didLogin) {
            return;
        }

        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        if (!didLogin) {
            return;
        }

        // # Log out
        await HomeScreen.logout();
    });

    const itWhenLoggedIn = (name: string, fn: () => Promise<void>) => {
        it(name, async () => {
            if (!didLogin) {
                return;
            }
            await fn();
        });
    };

    itWhenLoggedIn('should display tool calls with success status and results', async () => {
        // # Create a successful tool call with a result
        const toolCall = makeToolCall({
            name: 'fetch_data',
            status: ToolCallStatus.Success,
            result: JSON.stringify({data: 'Sample result data'}),
        });

        // # Create an agent post with the completed tool call
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [toolCall],
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify tool card and name rendered
        await waitForToolElement(`agents.tool_card.${toolCall.id}`);
        await waitForToolElement(`agents.tool_card.${toolCall.id}.name`);

        // # Navigate back
        await ChannelScreen.back();
    });

    itWhenLoggedIn('should display rejected status for rejected tool calls', async () => {
        // # Create a rejected tool call
        const toolCall = makeToolCall({
            name: 'dangerous_action',
            status: ToolCallStatus.Rejected,
        });

        // # Create an agent post with the rejected tool call
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [toolCall],
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify tool card rendered
        await waitForToolElement(`agents.tool_card.${toolCall.id}`);

        // # Tap the tool card header to expand it (rejected cards are collapsed by default)
        await element(by.id(`agents.tool_card.${toolCall.id}.header`)).tap();
        await wait(timeouts.ONE_SEC);

        // * Verify rejected status rendered
        await waitForToolElement(`agents.tool_card.${toolCall.id}.status.rejected`);

        // # Navigate back
        await ChannelScreen.back();
    });

    itWhenLoggedIn('should show Share and Keep Private buttons during result approval phase', async () => {
        // # Create a successful tool call (tool has executed)
        const toolCall = makeToolCall({
            name: 'web_search',
            status: ToolCallStatus.Success,
            result: JSON.stringify({results: ['result 1', 'result 2']}),
        });

        // # Create an agent post in Phase 2 (pending_tool_result = 'true')
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [toolCall],
            extraProps: {
                pending_tool_result: 'true',
            },
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify tool card and result-approval actions rendered
        await waitForToolElement(`agents.tool_card.${toolCall.id}`);
        await waitForToolElement(`agents.tool_card.${toolCall.id}.share`);
        await waitForToolElement(`agents.tool_card.${toolCall.id}.keep_private`);

        // # Navigate back
        await ChannelScreen.back();
    });

    itWhenLoggedIn('should display warning callout during result approval phase', async () => {
        // # Create a successful tool call with result
        const toolCall = makeToolCall({
            name: 'code_search',
            status: ToolCallStatus.Success,
            result: 'Found 3 matching files in the repository',
        });

        // # Create an agent post in Phase 2 (result approval)
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [toolCall],
            extraProps: {
                pending_tool_result: 'true',
            },
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify tool card and warning callout rendered
        await waitForToolElement(`agents.tool_card.${toolCall.id}`);
        await waitForToolElement(`agents.tool_card.${toolCall.id}.warning`);

        // # Navigate back
        await ChannelScreen.back();
    });

    itWhenLoggedIn('should display mix of pending and completed tool calls', async () => {
        // # Create a mix of tool calls in different states
        const pendingToolCall = makeToolCall({
            name: 'pending_action',
            status: ToolCallStatus.Pending,
        });
        const completedToolCall = makeToolCall({
            name: 'completed_action',
            status: ToolCallStatus.Success,
            result: 'Action completed successfully',
        });
        const rejectedToolCall = makeToolCall({
            name: 'rejected_action',
            status: ToolCallStatus.Rejected,
        });

        // # Create an agent post with mixed tool call states
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [pendingToolCall, completedToolCall, rejectedToolCall],
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify mixed tool cards and pending approval buttons rendered
        await waitForToolElement(`agents.tool_card.${pendingToolCall.id}`);
        await waitForToolElement(`agents.tool_card.${completedToolCall.id}`);
        await waitForToolElement(`agents.tool_card.${rejectedToolCall.id}`);
        await waitForToolElement(`agents.tool_card.${pendingToolCall.id}.approve`);
        await waitForToolElement(`agents.tool_card.${pendingToolCall.id}.reject`);

        // # Navigate back
        await ChannelScreen.back();
    });
});
