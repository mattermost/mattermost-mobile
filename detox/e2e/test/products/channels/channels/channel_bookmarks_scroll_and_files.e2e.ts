// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import path from 'path';

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    ChannelBookmark,
    Channel,
    Post,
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
import {isAndroid, isIos, reloadApp, timeouts, wait} from '@support/utils';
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

    it('MM-T5612_1 - should show scroll indicator when bookmarks exceed visible limit', async () => {
        const channelHeaderBookmarksList = by.id('channel_header.bookmarks.list');
        const firstBookmarkMatcher = by.text('Scroll Bookmark 1').withAncestor(channelHeaderBookmarksList);
        const lastBookmarkMatcher = by.text('Scroll Bookmark 12').withAncestor(channelHeaderBookmarksList);

        // # Navigate to the channel (12 bookmarks pre-created in beforeAll)
        await openChannel(channelT5612);

        try {
            await waitFor(element(channelHeaderBookmarksList)).toExist().withTimeout(timeouts.TEN_SEC);
        } catch {
            await ChannelInfoScreen.open();
            await ChannelInfoScreen.waitForBookmarkInChannelInfo(
                by.text('Scroll Bookmark 1').withAncestor(by.id('channel_info.bookmarks.list')),
                {textFallback: 'Scroll Bookmark 1'},
            );
            await ChannelInfoScreen.close();
            await waitFor(element(channelHeaderBookmarksList)).toExist().withTimeout(timeouts.TEN_SEC);
        }

        // * Verify that the first bookmark is visible
        await expect(element(firstBookmarkMatcher)).toBeVisible();

        // * Verify that the last bookmark starts off-screen
        await expect(element(lastBookmarkMatcher)).not.toBeVisible();

        // # Scroll the bookmark bar to reveal the last bookmark.
        if (isAndroid()) {
            const lastBookmark = element(lastBookmarkMatcher);
            const bookmarksList = element(channelHeaderBookmarksList);
            /* eslint-disable no-await-in-loop -- bounded scroll: stops as soon as target is found */
            for (let i = 0; i < 15; i++) {
                try {
                    await waitFor(lastBookmark).toExist().withTimeout(timeouts.TWO_SEC);
                    break;
                } catch {
                    if (i === 14) {
                        throw new Error('Scroll Bookmark 12 not found after 15 scroll attempts');
                    }
                    try {
                        await bookmarksList.scroll(500, 'right');
                    } catch {
                        await element(firstBookmarkMatcher).swipe('left', 'fast', 0.8, 0.7, 0.3);
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
            /* eslint-disable no-await-in-loop -- bounded scroll: stops as soon as target is found */
            for (let i = 0; i < 15; i++) {
                try {
                    await waitFor(element(firstBookmarkMatcher)).toExist().withTimeout(timeouts.TWO_SEC);
                    break;
                } catch {
                    if (i === 14) {
                        throw new Error('Scroll Bookmark 1 not found after scrolling back');
                    }
                    try {
                        await bookmarksList.scroll(500, 'left');
                    } catch {
                        await lastBookmark.swipe('right', 'fast', 0.8, 0.3, 0.7);
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
        } else {
            await waitFor(element(channelHeaderBookmarksList)).toExist().withTimeout(timeouts.TEN_SEC);
            /* eslint-disable no-await-in-loop -- bounded swipe: stops as soon as target is found */
            for (let i = 0; i < 12; i++) {
                try {
                    await waitFor(element(lastBookmarkMatcher)).toExist().withTimeout(timeouts.TWO_SEC);
                    break;
                } catch {
                    if (i === 11) {
                        throw new Error('Scroll Bookmark 12 not found after 12 swipe attempts');
                    }
                    try {
                        await element(channelHeaderBookmarksList).swipe('left', 'fast', 0.9, 0.5, 0.5);
                    } catch {
                        try {
                            await element(firstBookmarkMatcher).swipe('left', 'fast', 0.9, 0.5, 0.5);
                        } catch {
                            // Retry from the new scroll position.
                        }
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
            await waitFor(element(lastBookmarkMatcher)).toExist().withTimeout(timeouts.TEN_SEC);
        }

        // # Scroll back to the beginning
        if (!isAndroid()) {
            /* eslint-disable no-await-in-loop -- bounded swipe: stops as soon as target is found */
            for (let i = 0; i < 12; i++) {
                try {
                    await waitFor(element(firstBookmarkMatcher)).toExist().withTimeout(timeouts.TWO_SEC);
                    break;
                } catch {
                    if (i === 11) {
                        throw new Error('Scroll Bookmark 1 not found after scrolling back');
                    }
                    try {
                        await element(channelHeaderBookmarksList).swipe('right', 'fast', 0.9, 0.5, 0.5);
                    } catch {
                        try {
                            await element(lastBookmarkMatcher).swipe('right', 'fast', 0.9, 0.5, 0.5);
                        } catch {
                            // Retry from the new scroll position.
                        }
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
        }

        // iOS: the fast swipe can register as a long-press and open the bookmark actions sheet,
        // which occludes the header. Detect it by the Delete row and swipe it away first.
        try {
            const bookmarkActionsDelete = element(by.text('Delete'));
            await waitFor(bookmarkActionsDelete).toBeVisible().withTimeout(timeouts.TWO_SEC);
            await bookmarkActionsDelete.swipe('down', 'fast', 0.9, 0.5, 0.1);
            await wait(timeouts.ONE_SEC);
        } catch {
            // Action sheet not present — continue normally.

        }

        // # Go back to channel list
        await ChannelScreen.back();
    });

    it('MM-T69455_1 - should open file preview on tap and options on long press', async () => {
        // # Create the channel and BOTH bookmarks before the test user joins it.
        const {channel: channelT69455} = await Channel.apiCreateChannel(siteOneUrl, {
            type: 'O',
            teamId: testTeam.id,
        });

        const {bookmark: linkT69455, error: linkError} = await ChannelBookmark.apiCreateChannelBookmarkLink(
            siteOneUrl, channelT69455.id, 'Tap Link Bookmark', 'https://mattermost.com',
        );
        if (linkError || !linkT69455?.id) {
            throw new Error(`[MM-T69455_1] Failed to create bookmarkLinkT69455: ${JSON.stringify(linkError)}`);
        }

        const {fileId, error: uploadError} = await Post.apiUploadFileToChannel(
            siteOneUrl,
            channelT69455.id,
            path.resolve(__dirname, '../../../../support/fixtures/image.png'),
            {forBookmark: true},
        );
        if (uploadError || !fileId) {
            throw new Error(`[MM-T69455_1] Failed to upload file bookmark attachment: ${JSON.stringify(uploadError)}`);
        }
        const {bookmark: bookmarkFileT69455, error: fileBookmarkError} = await ChannelBookmark.apiCreateChannelBookmarkFile(
            siteOneUrl, channelT69455.id, 'Tap File Bookmark', fileId,
        );
        if (fileBookmarkError || !bookmarkFileT69455?.id) {
            throw new Error(`[MM-T69455_1] Failed to create bookmarkFileT69455: ${JSON.stringify(fileBookmarkError)}`);
        }

        await Channel.apiAddUserToChannel(siteOneUrl, testUser.id, channelT69455.id);

        await reloadApp();
        await ChannelListScreen.toBeVisible();

        const getHeaderBookmark = (bookmarkId: string) => element(
            by.
                id(`channel_bookmark.${bookmarkId}`).
                withAncestor(by.id('channel_header.bookmarks.list')),
        );

        const dismissGallery = async () => {
            if (isAndroid()) {
                await device.pressBack();
            } else {
                await element(by.id('gallery.header.close.button')).atIndex(0).tap();
            }
            await waitFor(element(by.id('gallery.header.close.button'))).not.toExist().withTimeout(timeouts.TEN_SEC);
        };

        // # Navigate to the channel with link and file bookmarks
        await openChannel(channelT69455);

        const fileBookmarkEl = getHeaderBookmark(bookmarkFileT69455.id);
        const linkBookmarkEl = getHeaderBookmark(linkT69455.id);
        const channelHeaderBookmarksList = by.id('channel_header.bookmarks.list');

        // Authoritative sync: both bookmarks must exist in channel info before
        // trusting the virtualized header FlatList (file chip can appear first).
        await ChannelInfoScreen.open();

        // onResync re-enters the channel between attempts. Bookmarks arrive via
        // fetchChannelBookmarks, which only runs on channel switch, so a bookmark that never
        // synced cannot be recovered by reopening this sheet alone.
        const resyncChannel = () => openChannel(channelT69455);
        await ChannelInfoScreen.waitForBookmarkInChannelInfo(
            by.id(`channel_bookmark.${bookmarkFileT69455.id}`).
                withAncestor(by.id('channel_info.bookmarks.list')),
            {bookmarkId: bookmarkFileT69455.id, textFallback: 'Tap File Bookmark', onResync: resyncChannel},
        );
        await ChannelInfoScreen.waitForBookmarkInChannelInfo(
            by.id(`channel_bookmark.${linkT69455.id}`).
                withAncestor(by.id('channel_info.bookmarks.list')),
            {bookmarkId: linkT69455.id, textFallback: 'Tap Link Bookmark', onResync: resyncChannel},
        );
        await ChannelInfoScreen.close();

        const ensureHeaderBookmarkVisible = async (bookmarkEl: ReturnType<typeof element>, label: string) => {
            try {
                await waitFor(bookmarkEl).toBeVisible().withTimeout(timeouts.FOUR_SEC);
                return;
            } catch {
                // Swipe the horizontal header list both directions.
            }

            /* eslint-disable no-await-in-loop -- bounded swipe until chip is on-screen */
            for (let i = 0; i < 8; i++) {
                try {
                    await waitFor(bookmarkEl).toBeVisible().withTimeout(timeouts.TWO_SEC);
                    return;
                } catch {
                    if (i === 7) {
                        throw new Error(`${label} not visible in channel header after sync + swipe`);
                    }
                    const direction = i % 2 === 0 ? 'left' : 'right';
                    try {
                        await element(channelHeaderBookmarksList).swipe(direction, 'fast', 0.9, 0.5, 0.5);
                    } catch {
                        // List may not be scrollable further in this direction.
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
        };

        await ensureHeaderBookmarkVisible(fileBookmarkEl, 'Tap File Bookmark');

        // # Tap the file bookmark while it is still on-screen
        await fileBookmarkEl.tap();

        // * Verify file preview gallery opens (tap must reach the gallery press handler)
        const galleryCloseButton = element(by.id('gallery.header.close.button'));
        await waitFor(galleryCloseButton).toExist().withTimeout(timeouts.TEN_SEC);

        // # Dismiss the gallery
        await dismissGallery();

        await ensureHeaderBookmarkVisible(linkBookmarkEl, 'Tap Link Bookmark');

        // # Long press the link bookmark to open options
        await linkBookmarkEl.longPress(timeouts.FOUR_SEC);

        // * Verify long press opens the bookmark options bottom sheet
        await expect(ChannelBookmarkScreen.editOption).toBeVisible();

        // Sheet has Edit/Copy/Share/Delete — no Cancel.
        await ChannelBookmarkScreen.dismissOptionsSheet();
        await ChannelScreen.toBeVisible();

        // # Go back to channel list
        await ChannelScreen.back();
        await ChannelListScreen.toBeVisible();
    });
});
