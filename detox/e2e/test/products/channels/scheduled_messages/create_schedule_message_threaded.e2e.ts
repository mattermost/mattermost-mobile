// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    Channel,
    Post,
    Setup,
    Team,
    User,
} from '@support/server_api';
import {assertServerBaseline} from '@support/server_baseline';
import {
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    ScheduleMessageScreen,
    LoginScreen,
    ServerScreen,
    DraftScreen,
    ThreadScreen,
} from '@support/ui/screen';
import {isAndroid, timeouts, wait, waitForElementToBeVisible} from '@support/utils';
import {expect} from 'detox';

describe('Scheduled Draft,', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;
    let testOtherUser: any;

    beforeAll(async () => {
        const {channel, team, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testTeam = team;
        testUser = user;

        ({user: testOtherUser} = await User.apiCreateUser(siteOneUrl));
        if (!testOtherUser?.id) {
            throw new Error('[beforeAll] Failed to create testOtherUser');
        }
        await Team.apiAddUserToTeam(siteOneUrl, testOtherUser.id, testTeam.id);
        await Channel.apiAddUserToChannel(siteOneUrl, testOtherUser.id, testChannel.id);

        // # Ensure the ScheduledPosts feature is enabled on the server so that
        // long-pressing the send button opens the schedule picker instead of
        // sending the message immediately.
        await assertServerBaseline(siteOneUrl, ['ServiceSettings.ScheduledPosts']);

        // # Log in to server
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);

        // The schedule labels are rendered in the device's timezone, which is not the Node
        // runner's in CI. Resolve it once from the timezone the app itself pushed on login.
        await ScheduleMessageScreen.resolveDeviceTimeZone(siteOneUrl, testUser.id);
    });

    beforeEach(async () => {
        // * Verify on channel list screen
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        // # Log out
        await HomeScreen.logout();
    });

    it('MM-T5767 should be able to create a scheduled message under a threaded post', async () => {
        const parentMessage = 'Root Post for Scheduled Message';
        const scheduledMessageText = 'Scheduled Message In a channel';
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await waitForElementToBeVisible(ChannelScreen.postInput, timeouts.FOUR_SEC);
        await ChannelScreen.postMessage(parentMessage);

        if (isAndroid()) {
            try {
                await ChannelScreen.postList.getFlatList().swipe('down', 'slow', 0.1);
            } catch {
                // swipe failed — longPressWithScrollRetry retries will handle it
            }
            await wait(timeouts.ONE_SEC);
        }

        // # Open reply thread
        const {post: parentPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        await ChannelScreen.openReplyThreadFor(parentPost.id, parentMessage);
        await waitForElementToBeVisible(ThreadScreen.postInput, timeouts.FOUR_SEC);
        await ThreadScreen.enterMessageToSchedule(scheduledMessageText);
        await ThreadScreen.longPressSendButton();
        await chooseScheduleMessageDate();
        await ChannelScreen.verifyScheduledDraftInfoInChannel(true);
        await ThreadScreen.back();
        await verifyScheduledCountOnChannelListScreen('1');

        // # Open scheduled message screen and verify count
        await ChannelListScreen.draftsButton.tap();
        await ScheduleMessageScreen.clickScheduledTab();
        await ScheduleMessageScreen.verifyCountOnScheduledTab('1');
        await ScheduleMessageScreen.assertScheduledMessageExists(scheduledMessageText);

        await DraftScreen.openDraftPostActions();
        await DraftScreen.sendDraft();
        await DraftScreen.backButton.tap();

        // * Verify the scheduled message is  shown in the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.openReplyThreadFor(parentPost.id, parentMessage);
        await expect(element(by.text(scheduledMessageText))).toBeVisible();

        await ThreadScreen.back();
        await ChannelScreen.back();
    });

    async function verifyScheduledCountOnChannelListScreen(draftCount: string) {
        await ChannelScreen.back();
        await ChannelListScreen.draftsButton.toBeVisible();
        await expect(element(by.id(ChannelListScreen.testID.scheduledMessageCountListScreen))).toHaveText(draftCount);
    }

    async function chooseScheduleMessageDate(): Promise<'tomorrow' | 'next_monday' | 'monday'> {
        // # Pick whichever schedule option the picker shows for today's day of week.
        const scheduleOption = await ChannelScreen.scheduleMessageForAvailableOption();
        await ChannelScreen.clickOnScheduledMessage();
        return scheduleOption;
    }
});
