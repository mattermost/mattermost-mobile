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
} from '@support/ui/screen';
import {timeouts, wait, waitForElementToBeVisible} from '@support/utils';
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

    it('MM-T5731 should be able to Delete a scheduled Message', async () => {
        const scheduledMessageText = 'Scheduled Message In a channel';
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.enterMessageToSchedule(scheduledMessageText);
        await ChannelScreen.longPressSendButton();
        await chooseScheduleMessageDate();
        await ChannelScreen.verifyScheduledDraftInfoInChannel();
        await verifyScheduledCountOnChannelListScreen('1');

        // # Open scheduled message screen and verify count
        await ChannelListScreen.draftsButton.tap();
        await ScheduleMessageScreen.clickScheduledTab();
        await ScheduleMessageScreen.verifyCountOnScheduledTab('1');
        await ScheduleMessageScreen.assertScheduledMessageExists(scheduledMessageText);

        await DraftScreen.openDraftPostActions();
        await ScheduleMessageScreen.deleteScheduledMessageFromDraftActions();
        await DraftScreen.backButton.tap();
        await verifyScheduledScheduledMessageDoesNotExist();
    });

    it('MM-T5730 should be able to Send a scheduled Message', async () => {
        const scheduledMessageText = 'Scheduled Message In a channel';
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await ChannelScreen.enterMessageToSchedule(scheduledMessageText);
        await ChannelScreen.longPressSendButton();
        await chooseScheduleMessageDate();
        await verifyScheduledCountOnChannelListScreen('1');

        // # Open scheduled message screen and verify count
        await ChannelListScreen.draftsButton.tap();
        await ScheduleMessageScreen.clickScheduledTab();
        await ScheduleMessageScreen.verifyCountOnScheduledTab('1');
        await ScheduleMessageScreen.assertScheduledMessageExists(scheduledMessageText);

        await DraftScreen.openDraftPostActions();
        await DraftScreen.sendDraft();

        await wait(timeouts.TWO_SEC);
        await waitForElementToBeVisible(DraftScreen.backButton, timeouts.FIVE_SEC);
        await DraftScreen.backButton.tap();

        // * Verify the scheduled message is  shown in the channel
        await ChannelScreen.open(channelsCategory, testChannel.name);

        // * Verify message is added to post list
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        const {postListPostItem} = ChannelScreen.getPostListPostItem(post.id, scheduledMessageText);
        await expect(postListPostItem).toBeVisible();

        await ChannelScreen.back();
        await verifyScheduledScheduledMessageDoesNotExist();
    });

    async function verifyScheduledCountOnChannelListScreen(draftCount: string) {
        await ChannelScreen.back();
        await ChannelListScreen.draftsButton.toBeVisible();
        await expect(element(by.id(ChannelListScreen.testID.scheduledMessageCountListScreen))).toHaveText(draftCount);
    }

    async function verifyScheduledScheduledMessageDoesNotExist() {
        await ChannelListScreen.draftsButton.toNotBeVisible();
        await expect(element(by.id(ChannelListScreen.testID.scheduledMessageCountListScreen))).not.toExist();
    }

    async function chooseScheduleMessageDate(): Promise<'tomorrow' | 'next_monday' | 'monday'> {
        // # Pick whichever schedule option the picker shows for today's day of week.
        const scheduleOption = await ChannelScreen.scheduleMessageForAvailableOption();
        await ChannelScreen.clickOnScheduledMessage();
        return scheduleOption;
    }
});
