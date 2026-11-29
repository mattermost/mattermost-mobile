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

    itWhenLoggedIn('should display tool call card with tool name for pending tool calls', async () => {
        // # Create a tool call with a known name
        const toolCall = makeToolCall({name: 'search_documents'});

        // # Create an agent post with pending tool calls (Phase 1)
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [toolCall],
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify tool approval set and card rendered
        await waitForToolElement('agents.tool_approval_set');
        await waitForToolElement(`agents.tool_card.${toolCall.id}`);
        await waitForToolElement(`agents.tool_card.${toolCall.id}.name`);

        // # Navigate back
        await ChannelScreen.back();
    });

    itWhenLoggedIn('should show Accept and Reject buttons for pending tool calls when user is requester', async () => {
        // # Create a pending tool call
        const toolCall = makeToolCall();

        // # Create an agent post where the test user is the requester
        await apiCreateAgentPost(siteOneUrl, {
            channelId: testChannel.id,
            requesterUserId: testUser.id,
            toolCalls: [toolCall],
        });

        // # Open the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.TWO_SEC);

        // * Verify Accept and Reject buttons rendered
        await waitForToolElement(`agents.tool_card.${toolCall.id}.approve`);
        await waitForToolElement(`agents.tool_card.${toolCall.id}.reject`);

        // # Navigate back
        await ChannelScreen.back();
    });
});
