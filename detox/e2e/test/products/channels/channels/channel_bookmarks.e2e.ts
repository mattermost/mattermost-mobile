// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    ChannelBookmark,
    Channel,
    Setup,
} from '@support/server_api';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {
    ChannelBookmarkScreen,
    ChannelInfoScreen,
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {isAndroid, isIos, reloadApp, timeouts, wait, waitForElementToExist, waitForElementToNotExist} from '@support/utils';
import {withTransportRetry} from '@support/utils/transport_retry';
import {expect, waitFor} from 'detox';

describe('Channels - Channel Bookmarks', () => {
    const serverOneDisplayName = 'Server 1';
    let testTeam: any;
    let testUser: any;
    let channelT5600: any;
    let channelT5601: any;
    let channelT5602: any;
    let channelT5605: any;
    let channelT5606: any;
    let channelT5607: any;
    let channelT5609: any;
    let channelT5610: any;
    let channelT5612: any;

    // apiCreateChannel owns no retry by design (apiInit's retryTransient is the single owner),
    // but these 11 bare calls have nothing above them, so one dropped request failed all 11 tests.
    // Generating the payload once makes the replay idempotent rather than duplicate-tolerant: the
    // server rejects a second channel with the same name, so a lost response is recovered by
    // fetching that name instead of leaving an untracked channel behind.
    const createChannel = async () => {
        const payload = Channel.generateRandomChannel(testTeam.id, 'O', 'channel');
        const {channel, error} = await withTransportRetry(
            () => Channel.apiCreateChannel(siteOneUrl, {channel: payload}),
            {
                idempotent: false,
                allowDuplicateWrites: true,
                label: 'channel_bookmarks createChannel',
                budgetMs: timeouts.HALF_MIN,
            },
        );

        let created = channel;
        if (!created?.id) {
            // This read only runs because the network just failed, so it is the likeliest call to
            // hit the same blip. It is a GET, so replaying it is free.
            const {channel: existing} = await withTransportRetry(
                () => Channel.apiGetChannelByName(siteOneUrl, testTeam.id, payload.name),
                {idempotent: true, label: 'channel_bookmarks recover created channel', budgetMs: timeouts.HALF_MIN},
            );
            created = existing;
        }
        if (!created?.id) {
            throw new Error(`channel_bookmarks: failed to create channel: ${JSON.stringify(error ?? 'no channel in response')}`);
        }

        // openChannel taps the sidebar row, which only exists for a member, so an ignored
        // failure here resurfaces as a missing row several steps later. A lost response can
        // still hide a committed write, so read the membership back rather than replaying the
        // POST, which would report success without knowing the user was added.
        const membership = await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, created.id);
        if (membership.error || !membership.member) {
            const {channels} = await withTransportRetry(
                () => Channel.apiGetChannelsForUser(siteOneUrl, testUser.id, testTeam.id),
                {idempotent: true, label: 'channel_bookmarks recover membership', budgetMs: timeouts.HALF_MIN},
            );
            const joined = Array.isArray(channels) && channels.some((c: {id: string}) => c.id === created.id);
            if (!joined) {
                throw new Error(`channel_bookmarks: failed to add the test user to ${payload.name}: ${JSON.stringify(membership.error ?? 'no member in response')}`);
            }
        }

        return created;
    };

    // The last sidebar row sits under the tab bar, so it can never satisfy Detox's default 75%
    // visibility threshold no matter how far the list scrolls. This suite used to pre-gate on
    // exactly that (waitFor(...).toBeVisible().whileElement(...).scroll(...)) and threw
    // "Unable to scroll down ... View is clipped by one or more of its superviews' bounds"
    // before ever reaching the call below -- one Channel Bookmarks test failed that way in every
    // sampled main run, rotating between sub-tests because the sidebar is name-sorted and
    // whichever channel sorts last is the one that gets clipped.
    //
    // tapSidebarPublicChannelDisplayName already handles this: it scrolls the row into view,
    // asserts at a 40% threshold, and taps the row's exposed top edge. Let it do its job.
    const openChannel = async (channel: any) => {
        await ChannelListScreen.toBeVisible();
        await ChannelListScreen.tapSidebarPublicChannelDisplayName(channel.name);
        await ChannelScreen.dismissScheduledPostTooltip();
        const channelScreen = await ChannelScreen.toBeVisible();
        if (isIos()) {
            await wait(timeouts.TWO_SEC);
        }
        return channelScreen;
    };

    beforeAll(async () => {
        const {team, user} = await Setup.apiInit(siteOneUrl);
        testTeam = team;
        testUser = user;

        // ── Create all test channels ──────────────────────────────────────────
        channelT5600 = await createChannel();
        channelT5601 = await createChannel();
        channelT5602 = await createChannel();
        await createChannel();
        channelT5605 = await createChannel();
        channelT5606 = await createChannel();
        channelT5607 = await createChannel();
        await createChannel();
        channelT5609 = await createChannel();
        channelT5610 = await createChannel();
        channelT5612 = await createChannel();

        // Connect before creating bookmarks so the client receives the WebSocket events; these
        // tests exercise bookmark UI, not the eventually-consistent channel-open fetch.
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);

        // ── Pre-create bookmarks ──────────────────────────────────────────────
        const {bookmark: bT5610} = await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5610.id, 'Original Bookmark', 'https://mattermost.com',
        );
        if (!bT5610?.id) {
            throw new Error('[beforeAll] Failed to create bookmarkT5610');
        }

        await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5605.id, 'No Favicon Bookmark', 'https://example.com',
        );
        const {bookmark: bT5606} = await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5606.id, 'Emoji Icon Test', 'https://example.com',
        );
        if (!bT5606?.id) {
            throw new Error('[beforeAll] Failed to create bookmarkT5606');
        }
        const {bookmark: bT5607} = await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5607.id, 'Revert Emoji Test', 'https://example.com',
        );
        if (!bT5607?.id) {
            throw new Error('[beforeAll] Failed to create bookmarkT5607');
        }
        await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5609.id, 'Banner Test Bookmark', 'https://mattermost.com',
        );

        /* eslint-disable no-await-in-loop */
        for (let i = 1; i <= 12; i++) {
            await ChannelBookmark.apiCreateChannelBookmarkLink(
                siteOneUrl, channelT5612.id, `Scroll Bookmark ${i}`, `https://example.com/${i}`,
            );
        }
        /* eslint-enable no-await-in-loop */

        // Reload after the WebSocket-backed setup has settled.
        await wait(timeouts.TWO_SEC);
        await reloadApp();
        await ChannelListScreen.toBeVisible();
    });

    beforeEach(async () => {
        await ChannelListScreen.toBeVisible();
    });

    afterEach(async () => {
        // Android safety net: Back up to 4x only if channel_list.screen not visible.
        if (isAndroid()) {
            try {
                await waitFor(ChannelBookmarkScreen.addErrorTitle).toBeVisible().withTimeout(timeouts.TWO_SEC);
                await ChannelBookmarkScreen.errorOkButton.tap();
            } catch {
                // No bookmark error alert is present.
            }

            // Back-press until the channel list is reached, then reload if it never is. TWO_SEC
            // detection: a 1s probe missed the fresh channel_list.screen and minimized the app.
            for (let i = 0; i < 4; i++) {
                try {
                    // eslint-disable-next-line no-await-in-loop
                    await waitFor(element(by.id('channel_list.screen'))).
                        toExist().
                        withTimeout(timeouts.TWO_SEC);
                    break; // Channel list is already showing — stop pressing back
                } catch {
                    // Not at channel list yet — dismiss the top-most layer
                    // eslint-disable-next-line no-await-in-loop
                    await device.pressBack();
                    // eslint-disable-next-line no-await-in-loop
                    await wait(timeouts.ONE_SEC);
                }
            }
            try {
                await waitFor(element(by.id('channel_list.screen'))).toExist().withTimeout(timeouts.TWO_SEC);
            } catch {
                await reloadApp();
                await waitFor(element(by.id('channel_list.screen'))).toExist().withTimeout(timeouts.TEN_SEC);
            }
        }
        try {
            await HomeScreen.channelListTab.tap();
        } catch {
            // Best-effort
        }
        await wait(timeouts.ONE_SEC);
    });

    afterAll(async () => {
        await HomeScreen.logout();
    });

    it('MM-T5600_1 - should show Add bookmark option in channel info on licensed server', async () => {
        // # Navigate to a channel
        await openChannel(channelT5600);

        // # Open channel info
        await ChannelInfoScreen.open();

        // * Verify that the "Add a bookmark" option is visible in channel info (Bookmarks Bar).
        // waitFor — the server's bookmark gate and canAddBookmarks may still be settling
        // after the beforeAll reload (a bare expect raced "Config changed").
        await waitFor(element(by.id('channel_info.add_bookmark.button'))).
            toBeVisible().
            withTimeout(timeouts.TWENTY_SEC);

        // # Go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T5601_1 - should show Add bookmark option when no bookmarks exist in channel', async () => {
        // # Navigate to a new channel with no bookmarks
        await openChannel(channelT5601);

        // # Open channel info screen
        await ChannelInfoScreen.open();

        // * Verify "Add a bookmark" option is displayed even with no existing bookmarks
        await waitFor(element(by.id('channel_info.add_bookmark.button'))).
            toBeVisible().
            withTimeout(timeouts.TWENTY_SEC);

        // # Go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    // Unskipped: create omits invalid auto-detected image_url so sites like
    // example.com (favicon data:,) still save as link bookmarks.
    it('MM-T5602_1 - should be able to add a bookmark link via channel info', async () => {
        // # Navigate to the channel
        await openChannel(channelT5602);

        // # Open channel info and tap "Add a bookmark"
        await ChannelInfoScreen.open();

        // The Add Bookmark button can be missing on iOS while the feature flag and
        // canAddBookmarks observable settle, so wait for it with a long timeout.
        await waitFor(element(by.id('channel_info.add_bookmark.button'))).
            toBeVisible().
            withTimeout(timeouts.TWENTY_SEC);

        await ChannelInfoScreen.tapAddBookmark();

        // # Tap "Add a link"
        await ChannelBookmarkScreen.tapAddALinkOption();

        // * Verify the Add a bookmark modal opens
        await ChannelBookmarkScreen.toBeVisible();

        // # Enter a URL whose OG favicon is invalid (data:,) and a manual title —
        // create must still succeed after omitting bad image_url.
        const linkInput = ChannelBookmarkScreen.getLinkInput();
        const bookmarkTitle = 'E2E Bookmark Link';
        await ChannelBookmarkScreen.runUnsynchronized(async () => {
            await linkInput.tap();
            await linkInput.typeText('https://example.com');

            // Let the OG debounce start, then wait it out so save uses a settled bookmark
            // (link_url set, image_url already normalized) instead of a mid-fetch payload.
            await wait(timeouts.ONE_SEC);
            await ChannelBookmarkScreen.waitForLinkLoadingToFinish(timeouts.TWENTY_SEC);
            const titleInput = ChannelBookmarkScreen.getTitleInput();
            await waitForElementToExist(titleInput, timeouts.TEN_SEC);
            await titleInput.tap();
            await titleInput.replaceText(bookmarkTitle);
            await ChannelBookmarkScreen.waitForTitleValue(bookmarkTitle);
            await waitFor(ChannelBookmarkScreen.saveButton).
                toBeVisible().
                withTimeout(timeouts.TEN_SEC);
            await ChannelBookmarkScreen.saveButton.tap();
        });
        await wait(timeouts.TWO_SEC);

        // * Verify save succeeded rather than dismissing a failed form.
        await expect(ChannelBookmarkScreen.addErrorTitle).not.toBeVisible();
        await waitForElementToNotExist(ChannelBookmarkScreen.channelBookmarkScreen, timeouts.TWENTY_SEC);
        await ChannelInfoScreen.scrollToBookmarks();

        // * Verify the bookmark is visible in channel info. The title also mounts in the header
        // bar behind the modal, so accept that as proof if channel_info never shows it.
        const infoBookmark = element(
            by.text(bookmarkTitle).withAncestor(by.id('channel_info.bookmarks.list')),
        );
        const headerBookmark = element(
            by.text(bookmarkTitle).withAncestor(by.id('channel_header.bookmarks.list')),
        );
        try {
            await waitFor(infoBookmark).toExist().withTimeout(timeouts.TEN_SEC);
        } catch {
            await waitFor(headerBookmark).toExist().withTimeout(timeouts.TEN_SEC);
        }

        // # Close channel info and go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });
});
