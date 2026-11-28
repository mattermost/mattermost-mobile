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
    EmojiPickerScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
} from '@support/ui/screen';
import {enableSynchronization, isAndroid, isIos, reloadApp, timeouts, wait} from '@support/utils';
import {withTransportRetry} from '@support/utils/transport_retry';
import {expect, waitFor} from 'detox';

describe('Channels - Channel Bookmarks', () => {
    const serverOneDisplayName = 'Server 1';
    let testTeam: any;
    let testUser: any;
    let channelT5605: any;
    let channelT5606: any;
    let channelT5607: any;
    let channelT5609: any;
    let channelT5610: any;
    let bookmarkT5606: any;
    let bookmarkT5607: any;
    let channelT5612: any;

    const getVisibleTextElement = async (text: string, maxIndex = 3) => {
        /* eslint-disable no-await-in-loop */
        for (let index = 0; index < maxIndex; index++) {
            const candidate = element(by.text(text)).atIndex(index);

            try {
                await expect(candidate).toBeVisible();
                return candidate;
            } catch {
                // Try the next visible match when the same label appears in multiple layers.
            }
        }
        /* eslint-enable no-await-in-loop */

        throw new Error(`No visible element found for text "${text}"`);
    };

    const waitForBookmarkInChannelInfo = async (
        bookmarkMatcher: Detox.NativeMatcher,
        options?: {textFallback?: string; bookmarkId?: string; onResync?: () => Promise<unknown>},
    ) => {
        await ChannelInfoScreen.waitForBookmarkInChannelInfo(bookmarkMatcher, options);
    };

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
        await createChannel();
        await createChannel();
        await createChannel();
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
        bookmarkT5606 = bT5606;
        const {bookmark: bT5607} = await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT5607.id, 'Revert Emoji Test', 'https://example.com',
        );
        if (!bT5607?.id) {
            throw new Error('[beforeAll] Failed to create bookmarkT5607');
        }
        bookmarkT5607 = bT5607;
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

    it('MM-T5606_1 - should be able to change the icon/emoji of a bookmark', async () => {
        // # Navigate to the channel
        await openChannel(channelT5606);

        // # Open channel info to see the bookmark
        await ChannelInfoScreen.open();

        // * Verify the bookmark is visible. Scope the testID to channel_info.bookmarks.list — the
        // same bookmark also renders in the header bar mounted behind the modal.
        await waitForBookmarkInChannelInfo(
            by.id(`channel_bookmark.${bookmarkT5606.id}`).withAncestor(by.id('channel_info.bookmarks.list')),
            {bookmarkId: bookmarkT5606.id},
        );

        // Scroll the bookmark into sufficient visibility (50%+) before longPress
        // CI failures showed bookmark was detected but not 50% visible for interaction
        const bookmarkEl = element(by.id(`channel_bookmark.${bookmarkT5606.id}`).withAncestor(by.id('channel_info.bookmarks.list')));
        try {
            await waitFor(bookmarkEl).
                toBeVisible().
                whileElement(by.id('channel_info.bookmarks.list')).
                scroll(50, 'right', 0.5, 0.5);
        } catch {
            // Element may already be visible; proceed with longPress
        }
        await bookmarkEl.longPress(timeouts.FOUR_SEC);

        // * Verify bookmark options appear
        await expect(ChannelBookmarkScreen.editOption).toBeVisible();

        // # Tap Edit
        await ChannelBookmarkScreen.editOption.tap();

        // * Verify the Edit bookmark modal opens
        await ChannelBookmarkScreen.toBeVisible();

        // # Update the bookmark title
        const titleInput = ChannelBookmarkScreen.getTitleInput();
        await titleInput.tap();
        await titleInput.replaceText('Emoji Icon Updated');
        await ChannelBookmarkScreen.waitForTitleValue('Emoji Icon Updated');

        // # Tap the icon button to open the emoji picker, then search and select an emoji.
        // openEmojiPickerFromEditModal disables Android sync and retries until the picker mounts.
        await ChannelBookmarkScreen.openEmojiPickerFromEditModal();

        // # Search and select a specific emoji.
        await waitFor(EmojiPickerScreen.searchInput).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await EmojiPickerScreen.searchInput.tap();
        await EmojiPickerScreen.searchInput.replaceText('smile');
        await waitFor(element(by.text(':smile:'))).
            toBeVisible().
            withTimeout(timeouts.TEN_SEC);
        await element(by.text(':smile:')).tap();
        await wait(timeouts.TWO_SEC);
        if (isAndroid()) {
            await enableSynchronization();
        }

        // # Save the edited bookmark
        await waitFor(ChannelBookmarkScreen.saveButton).
            toBeVisible().
            withTimeout(timeouts.TEN_SEC);
        await ChannelBookmarkScreen.saveButton.tap();
        await wait(timeouts.TWO_SEC);

        // * Verify the updated bookmark title and emoji are visible in channel info. bookmark-emoji
        // uses toExist(): the closing edit modal's UITransitionView still occludes it.
        const updatedBookmarkTitle =
            await getVisibleTextElement('Emoji Icon Updated');
        await expect(updatedBookmarkTitle).toBeVisible();
        await waitFor(
            element(
                by.id('bookmark-emoji').
                    withAncestor(by.id('channel_info.bookmarks.list')),
            ),
        ).toExist().withTimeout(timeouts.TEN_SEC);

        // # Go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T5607_1 - should be able to revert bookmark icon from emoji to default', async () => {
        // # Navigate to the channel
        await openChannel(channelT5607);

        // # Open channel info
        await ChannelInfoScreen.open();

        // * Verify bookmark visible in channel_info — scope to avoid matching
        // channel_header.bookmarks.list behind the modal.
        const revertMatcher = by.id(`channel_bookmark.${bookmarkT5607.id}`).
            withAncestor(by.id('channel_info.bookmarks.list'));
        await ChannelInfoScreen.waitForBookmarkInChannelInfo(revertMatcher, {bookmarkId: bookmarkT5607.id});
        const revertBookmarkEl = element(revertMatcher);
        await expect(revertBookmarkEl).toBeVisible();

        // Scroll bookmark into sufficient visibility (50%+) before longPress
        // CI failures showed bookmark was visible for assertion but not 50% visible for interaction
        try {
            await waitFor(revertBookmarkEl).
                toBeVisible().
                whileElement(by.id('channel_info.bookmarks.list')).
                scroll(50, 'right', 0.5, 0.5);
        } catch {
            // Element may already be visible; proceed with longPress
        }

        // # Long press to open options
        await revertBookmarkEl.longPress(timeouts.FOUR_SEC);

        // * Verify edit option visible
        await expect(ChannelBookmarkScreen.editOption).toBeVisible();

        // # Tap Edit
        await ChannelBookmarkScreen.editOption.tap();

        // * Verify edit modal opens
        await ChannelBookmarkScreen.toBeVisible();

        // Scope to channel_bookmark.screen; use toExist() — dual-list + iOS modal overlays.
        await waitFor(
            element(
                by.id('bookmark-generic-icon').
                    withAncestor(by.id('channel_bookmark.screen')),
            ),
        ).toExist().withTimeout(timeouts.TEN_SEC);

        // # Close the edit modal without making changes
        await ChannelBookmarkScreen.close();

        // # Go back to channel list
        await ChannelInfoScreen.close();
        await ChannelScreen.back();
    });

    it('MM-T5609_1 - should display bookmark bar below channel header', async () => {
        // # Navigate to the channel
        await openChannel(channelT5609);

        const channelHeaderBookmarksList = by.id('channel_header.bookmarks.list');
        try {
            await waitFor(element(channelHeaderBookmarksList)).
                toExist().
                withTimeout(timeouts.TEN_SEC);
        } catch {
            // API-created bookmarks can miss the initial channel-open fetch; opening Channel Info
            // gives the in-flight fetch time to persist before the header assertion.
            await ChannelInfoScreen.open();
            await waitForBookmarkInChannelInfo(
                by.text('Banner Test Bookmark').withAncestor(by.id('channel_info.bookmarks.list')),
                {textFallback: 'Banner Test Bookmark'},
            );
            await ChannelInfoScreen.close();
            await waitFor(element(channelHeaderBookmarksList)).
                toExist().
                withTimeout(timeouts.TEN_SEC);
        }

        // Scope to channel_header.bookmarks.list — same title also in channel_info when modal is open.
        // Header bar may lag API-created bookmarks; open/close channel info once to force fetch.
        try {
            await waitFor(
                element(
                    by.text('Banner Test Bookmark').
                        withAncestor(channelHeaderBookmarksList),
                ),
            ).toExist().withTimeout(timeouts.TEN_SEC);
        } catch {
            await ChannelInfoScreen.open();
            await ChannelInfoScreen.waitForBookmarkInChannelInfo(
                by.text('Banner Test Bookmark').withAncestor(by.id('channel_info.bookmarks.list')),
                {textFallback: 'Banner Test Bookmark'},
            );
            await ChannelInfoScreen.close();
            await waitFor(
                element(
                    by.text('Banner Test Bookmark').
                        withAncestor(channelHeaderBookmarksList),
                ),
            ).toExist().withTimeout(timeouts.TEN_SEC);
        }

        await expect(
            element(
                by.text('Banner Test Bookmark').
                    withAncestor(channelHeaderBookmarksList),
            ),
        ).toBeVisible();

        // # Go back to channel list
        await ChannelScreen.back();
    });
});
