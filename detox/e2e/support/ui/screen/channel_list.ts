// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {
    Alert,
    NavigationHeader,
    PlusMenu,
    TeamSidebar,
} from '@support/ui/component';
import {dismissKnownModals} from '@support/ui/modal_dismiss';
import {HomeScreen} from '@support/ui/screen';
import {
    isAndroid,
    isIos,
    tapNativeBackButton,
    timeouts,
    wait,
    waitForElementToExist,
    waitForElementToNotExist,
    withSynchronizationDisabled,
} from '@support/utils';
import {expect, waitFor} from 'detox';

const MAX_CHANNEL_ITEM_VISIBILITY_SCROLLS = 6;

// Detox actions carry no timeout, so one that never completes takes the whole file with it
// (main 0869dc8). Only for optional scrolls — if the result is asserted right after, the
// scroll must stay synchronized so the list settles.
/**
 * Runs an optional scroll with synchronization off. Only the scroll is best effort: an error from turning
 * synchronization off or on is not, since the idling resources it leaves broken report the app busy until the file
 * times out.
 * @param scroll - the scroll action
 */
async function bestEffortScroll(scroll: () => Promise<unknown>): Promise<void> {
    await withSynchronizationDisabled(async () => {
        try {
            await scroll();
        } catch {
            // List not scrollable, already at the boundary, or not mounted yet.
        }
    });
}

class ChannelListScreen {
    testID = {
        categoryHeaderPrefix: 'channel_list.category_header.',
        categoryPrefix: 'channel_list.category.',
        channelList: 'channel_list.flat_list',
        sidebarScrollView: 'channel_list.scroll_view',
        draftChannelInfo: 'draft_post.channel_info',
        draftbuttonListScreen: 'channel_list.drafts.button',
        draftCountListScreen: 'channel_list.drafts.count',
        scheduledMessageCountListScreen: 'channel_list.scheduled_post.count',
        teamItemPrefix: 'team_sidebar.team_list.team_item.',
        channelListScreen: 'channel_list.screen',
        serverIcon: 'channel_list.servers.server_icon',
        headerTeamDisplayName: 'channel_list_header.team_display_name',
        headerServerDisplayName: 'channel_list_header.server_display_name',
        headerTeamButton: 'channel_list_header.team.button',
        headerLogoutButton: 'channel_list_header.logout.button',
        loadingErrorTitle: 'loading_error.title',
        loadingErrorRetryButton: 'loading_error.retry.button',
        headerPlusButton: 'channel_list_header.plus.button',
        subheaderSearchFieldButton: 'channel_list_subheader.search_field.button',
        findChannelsInput: 'channel_list.search_field.find_channels.input',
        threadsButton: 'channel_list.threads.button',
    };

    channelListScreen = element(by.id(this.testID.channelListScreen));
    channelList = element(by.id(this.testID.channelList));

    // On iOS the categories list grows to its full height inside this outer list, so only the outer one scrolls.
    sidebarScroller = isIos() ? element(by.id(this.testID.sidebarScrollView)) : this.channelList;
    serverIcon = element(by.id(this.testID.serverIcon));
    headerTeamDisplayName = element(by.id(this.testID.headerTeamDisplayName));
    headerServerDisplayName = element(by.id(this.testID.headerServerDisplayName));

    // Only rendered once a team is loaded; the no-team header reuses headerTeamDisplayName for the server name
    headerTeamButton = element(by.id(this.testID.headerTeamButton));

    // Shown while no team is loaded, with the "Couldn't load <server>" placeholder, which keeps the channelListScreen testID
    headerLogoutButton = element(by.id(this.testID.headerLogoutButton));
    loadingErrorTitle = element(by.id(this.testID.loadingErrorTitle));
    loadingErrorRetryButton = element(by.id(this.testID.loadingErrorRetryButton));
    headerPlusButton = element(by.id(this.testID.headerPlusButton));
    subheaderSearchFieldButton = element(by.id(this.testID.subheaderSearchFieldButton));
    findChannelsInput = element(by.id(this.testID.findChannelsInput));
    threadsButton = element(by.id(this.testID.threadsButton));

    // convenience props
    teamFlatList = TeamSidebar.teamFlatList;
    browseChannelsItem = PlusMenu.browseChannelsItem;
    createNewChannelItem = PlusMenu.createNewChannelItem;
    openDirectMessageItem = PlusMenu.openDirectMessageItem;
    invitePeopleToTeamItem = PlusMenu.invitePeopleToTeamItem;

    getCategoryCollapsed = (categoryKey: string) => {
        return element(by.id(`${this.testID.categoryHeaderPrefix}${categoryKey}.collapsed.true`));
    };

    getCategoryExpanded = (categoryKey: string) => {
        return element(by.id(`${this.testID.categoryHeaderPrefix}${categoryKey}.collapsed.false`));
    };

    getCategoryHeaderDisplayName = (categoryKey: string) => {
        return element(by.id(`${this.testID.categoryHeaderPrefix}${categoryKey}.display_name`));
    };

    getChannelItem = (categoryKey: string, channelName: string) => {
        return element(by.id(`${this.testID.categoryPrefix}${categoryKey}.channel_item.${channelName}`));
    };

    getChannelItemDisplayName = (categoryKey: string, channelName: string) => {
        return element(by.id(`${this.testID.categoryPrefix}${categoryKey}.channel_item.${channelName}.display_name`));
    };

    // The row is written after the channel, so wait for it before archiving a channel the
    // user was just added to; otherwise the app's pre-archive fetch can land last.
    waitForChannelItem = async (categoryKey: string, channelName: string) => {
        await waitFor(this.getChannelItemDisplayName(categoryKey, channelName)).toExist().withTimeout(timeouts.HALF_MIN);
    };

    // Mention-count badge on a sidebar row. Badge returns null while its count is 0, so
    // `not.toExist()` is the "unread but not mentioned" assertion, not a visibility check.
    getChannelItemBadge = (categoryKey: string, channelName: string) => {
        return element(by.id(`${this.testID.categoryPrefix}${categoryKey}.channel_item.${channelName}.badge`));
    };

    ensureCategoryExpanded = async (categoryKey: string) => {
        try {
            await waitForElementToExist(this.getCategoryCollapsed(categoryKey), timeouts.TWO_SEC);
            await this.getCategoryCollapsed(categoryKey).tap();
            await wait(timeouts.ONE_SEC);
        } catch {
            // Category already expanded or header not yet rendered
        }
    };

    waitForSidebarPublicChannelDisplayNameVisible = async (channelName: string, timeout = timeouts.ONE_MIN) => {
        const deadline = Date.now() + timeout;
        const categories = ['channels', 'unreads', 'favorites'] as const;

        await bestEffortScroll(() => this.sidebarScroller.scrollTo('top'));
        await this.ensureCategoryExpanded('channels');

        try {
            const channelsHeader = this.getCategoryHeaderDisplayName('channels');
            const headerTimeout = Math.min(timeouts.TEN_SEC, timeout);
            await waitForElementToExist(channelsHeader, headerTimeout);
        } catch {
            // Header not visible yet — keep polling categories.
        }

        /* eslint-disable no-await-in-loop */
        while (Date.now() < deadline) {
            for (const cat of categories) {
                const remaining = deadline - Date.now();
                if (remaining <= 0) {
                    break;
                }
                try {
                    await waitForElementToExist(
                        this.getChannelItemDisplayName(cat, channelName),
                        Math.min(timeouts.THREE_SEC, remaining),
                    );
                    return cat;
                } catch {
                    // Not in this category yet — try the next
                }
            }
            await bestEffortScroll(() => this.sidebarScroller.scroll(280, 'down', 0.5, 0.45));
        }
        /* eslint-enable no-await-in-loop */

        const probes: Array<{name: string; el: Detox.NativeElement}> = [
            {name: 'channel_list.screen', el: this.channelListScreen},
            {name: 'channel_list_header.team_display_name', el: this.headerTeamDisplayName},
            {name: 'category_header.channels.display_name', el: this.getCategoryHeaderDisplayName('channels')},
            {name: 'category_header.favorites.display_name', el: this.getCategoryHeaderDisplayName('favorites')},
            {name: 'category_header.direct_messages.display_name', el: this.getCategoryHeaderDisplayName('direct_messages')},
        ];
        const probeResults: string[] = [];
        /* eslint-disable no-await-in-loop */
        for (const probe of probes) {
            try {
                await waitForElementToExist(probe.el, timeouts.HALF_SEC);
                probeResults.push(`${probe.name}=present`);
            } catch {
                probeResults.push(`${probe.name}=absent`);
            }
        }
        /* eslint-enable no-await-in-loop */
        // eslint-disable-next-line no-console
        console.warn(
            `[waitForSidebarPublicChannelDisplayNameVisible] FAIL channelName=${channelName} ` +
            `categoriesProbed=[${categories.join(',')}] state={${probeResults.join('; ')}}`,
        );

        throw new Error(`Sidebar channel display name not visible (channel="${channelName}")`);
    };

    tapSidebarPublicChannelDisplayName = async (channelName: string, timeout = timeouts.ONE_MIN) => {
        const category = await this.waitForSidebarPublicChannelDisplayNameVisible(channelName, timeout);
        const container = this.getChannelItem(category, channelName);
        const label = this.getChannelItemDisplayName(category, channelName);

        if (isIos()) {
            /* eslint-disable no-await-in-loop -- bounded visibility scan */
            for (let attempt = 0; attempt < MAX_CHANNEL_ITEM_VISIBILITY_SCROLLS; attempt++) {
                try {
                    await expect(label).toBeVisible(40);
                    break;
                } catch {
                    try {
                        // Synchronized on purpose: the next loop iteration asserts visibility,
                        // so the list has to settle first.
                        await this.sidebarScroller.scroll(100, 'down', 0.5, 0.3);
                    } catch {
                        // The final assertion reports if the list edge still clips the row.
                    }
                }
            }
            /* eslint-enable no-await-in-loop */
            await expect(label).toBeVisible(40);

            // Tap the label, mid-row: the edge tap below sits two pixels from the neighbouring
            // row and can open the wrong channel.
            try {
                await label.tap();
                return;
            } catch {
                // Clipped by the tab bar — fall through to the edge tap that handles that case.
            }

            // The last row can remain clipped by the tab bar, so tap its exposed top edge.
            await container.tap({x: 20, y: 2});
            return;
        }

        /* eslint-disable no-await-in-loop -- bounded retry: scroll until the clipped row is visible */
        for (let attempt = 0; attempt < MAX_CHANNEL_ITEM_VISIBILITY_SCROLLS; attempt++) {
            try {
                await expect(label).toBeVisible(15);
                break;
            } catch {
                try {
                    await this.sidebarScroller.scroll(100, 'down', 0.5, 0.3);
                } catch {
                    // List edge reached — the taps below still report if it stays clipped.
                }
            }
        }
        /* eslint-enable no-await-in-loop */

        try {
            await waitForElementToExist(container, timeouts.TWO_SEC);
            await container.tap();
            return;
        } catch {
            // Container not hittable — try the label as a fallback
        }
        try {
            await waitForElementToExist(label, timeouts.TWO_SEC);
            await label.tap();
            return;
        } catch {
            // Report the resolved category below.
        }
        throw new Error(`Sidebar channel item not hittable for channel: ${channelName}; category: ${category}`);
    };

    getTeamItemSelected = (teamId: string) => {
        return element(by.id(`${this.testID.teamItemPrefix}${teamId}.selected`));
    };

    getTeamItemNotSelected = (teamId: string) => {
        return element(by.id(`${this.testID.teamItemPrefix}${teamId}.not_selected`));
    };

    getTeamItemDisplayNameAbbreviation = (teamId: string) => {
        return element(by.id(`${this.testID.teamItemPrefix}${teamId}.team_icon.display_name_abbreviation`));
    };

    private dismissAnyOpenModals = async (): Promise<void> => {
        await dismissKnownModals(5);
    };

    private dismissPostOptionsIfOpen = async (): Promise<void> => {
        const sheet = element(by.id('post_options.screen'));
        try {
            await waitForElementToExist(sheet, timeouts.ONE_SEC);
        } catch {
            return;
        }
        if (isIos()) {
            await sheet.swipe('down');
        } else {
            await device.pressBack();
        }
        await waitForElementToNotExist(sheet, timeouts.FIVE_SEC);
    };

    private popBackUntilChannelList = async (): Promise<void> => {
        /* eslint-disable no-await-in-loop -- sequential back navigation */
        for (let i = 0; i < 3; i++) {
            try {
                await waitForElementToExist(this.channelListScreen, timeouts.ONE_SEC);
                return;
            } catch {
                // Not on channel list yet.
            }

            // Browse Channels modal blocks the sidebar — close it before back navigation.
            try {
                const browseChannelsScreen = element(by.id('browse_channels.screen'));
                await waitForElementToExist(browseChannelsScreen, timeouts.TWO_SEC);
                await element(by.id('close.browse_channels.button')).tap();
                await waitForElementToNotExist(browseChannelsScreen, timeouts.TEN_SEC);
                await wait(timeouts.ONE_SEC);
                continue;
            } catch {
                // Browse Channels is not open.
            }
            let popped = false;

            // Search & permalink are bottom tabs with no close or back button, so switch to the
            // channel-list tab rather than falling through to a shard-poisoning relaunch.
            try {
                await waitForElementToExist(HomeScreen.channelListTab, timeouts.TWO_SEC);
                await HomeScreen.channelListTab.tap();
                await wait(timeouts.ONE_SEC);
                popped = true;
            } catch {
                // Home tab not hittable — fall through to back-button probes.
            }
            if (!popped) {
                try {
                    await waitForElementToExist(NavigationHeader.backButton, timeouts.TWO_SEC);
                    await NavigationHeader.backButton.tap();
                    await wait(timeouts.ONE_SEC);
                    popped = true;
                } catch {
                    // No custom NavigationHeader back — fall through to native back.
                }
            }
            if (!popped) {
                try {
                    await tapNativeBackButton(timeouts.TWO_SEC);
                    await wait(timeouts.ONE_SEC);
                    popped = true;
                } catch {
                    // Neither back button available — bail.
                }
            }
            if (!popped) {
                return;
            }
        }
        /* eslint-enable no-await-in-loop */
    };

    recoverFromCategoriesLoadError = async () => {
        try {
            const retryButton = element(by.text('Retry')).atIndex(0);
            await waitForElementToExist(retryButton, timeouts.TWO_SEC);
            // eslint-disable-next-line no-console
            console.warn('[ChannelListScreen] Categories failed to load — tapping the app\'s Retry');
            await retryButton.tap();
        } catch {
            // Not the categories error state (list may just be loading).
            return;
        }
        try {
            await waitForElementToNotExist(element(by.id('categories.loading')), timeouts.TWENTY_SEC);
        } catch {
            // Loading indicator already gone or never shown.
        }
    };

    toBeVisible = async (timeout = timeouts.HALF_MIN) => {
        const recoverAndWait = async () => {
            try {
                if (isIos()) {
                    await this.dismissPostOptionsIfOpen();
                }
                await this.dismissAnyOpenModals();
                await this.popBackUntilChannelList();
            } catch {
                // Recovery is best-effort.
            }
            await waitForElementToExist(this.channelListScreen, timeout);
            try {
                await waitForElementToNotExist(element(by.id('categories.loading')), timeouts.TWENTY_SEC);
            } catch {
                // Loading indicator already gone or never shown.
            }

            try {
                await waitForElementToExist(this.channelList, timeouts.THREE_SEC);
            } catch {
                await this.recoverFromCategoriesLoadError();
            }

            // FlashList unmounts while categories are loading — waiting only for
            // channel_list.screen lets callers race an empty sidebar (MM-T5600+).
            await waitForElementToExist(this.channelList, timeout);
        };

        try {
            if (isIos()) {
                await withSynchronizationDisabled(recoverAndWait);
            } else {
                await recoverAndWait();
            }
        } catch (firstError) {
            // eslint-disable-next-line no-console
            console.warn('[ChannelListScreen.toBeVisible] Channel list not found — attempting recovery relaunch');
            try {
                await device.launchApp({newInstance: true, launchArgs: {detoxEnableSynchronization: 0}});

                try {
                    const savePasswordAlert = element(by.label('Save Password')).atIndex(0);
                    await waitForElementToExist(savePasswordAlert, timeouts.TWO_SEC);
                    await element(by.label('Not Now')).atIndex(0).tap();
                    await wait(timeouts.ONE_SEC);
                } catch {
                    // Alert not present, proceed normally
                }

                /* eslint-disable no-await-in-loop -- sequential back-navigation: each tap must complete before probing again */
                for (let i = 0; i < 3; i++) {
                    try {
                        // Quick probe — don't wait long; if back button isn't there, we're done.
                        await waitForElementToExist(NavigationHeader.backButton, timeouts.FOUR_SEC);
                        await NavigationHeader.backButton.tap();
                        await wait(timeouts.ONE_SEC);
                    } catch {
                        // Back button not found — already at channel list (or login screen).
                        break;
                    }
                }
                /* eslint-enable no-await-in-loop */

                await waitForElementToExist(this.channelListScreen, timeouts.TWO_MIN);
                try {
                    await waitForElementToNotExist(element(by.id('categories.loading')), timeouts.TWENTY_SEC);
                } catch {
                    // Loading indicator already gone or never shown.
                }
                await this.recoverFromCategoriesLoadError();
                await waitForElementToExist(this.channelList, timeouts.TWO_MIN);
            } catch (recoveryError) {
                // eslint-disable-next-line no-console
                console.warn('[ChannelListScreen.toBeVisible] Recovery relaunch also failed:', recoveryError);
                throw firstError;
            }
        }

        return this.channelListScreen;
    };

    open = async () => {
        // # Open channel list screen
        if (isIos()) {
            return withSynchronizationDisabled(async () => {
                await this.dismissPostOptionsIfOpen();
                try {
                    await waitForElementToExist(HomeScreen.channelListTab, timeouts.TEN_SEC);
                } catch {
                    await this.popBackUntilChannelList();
                    await waitForElementToExist(HomeScreen.channelListTab, timeouts.TEN_SEC);
                }
                await HomeScreen.channelListTab.tap();
                return this.toBeVisible();
            });
        }

        try {
            await waitForElementToExist(HomeScreen.channelListTab, timeouts.TEN_SEC);
        } catch {
            await this.popBackUntilChannelList();
            await waitForElementToExist(HomeScreen.channelListTab, timeouts.TEN_SEC);
        }
        await HomeScreen.channelListTab.tap();

        return this.toBeVisible();
    };

    // afterMenuOpen runs with the plus menu open and, on Android, inside the same sync-off window as the
    // plus tap. A caller that taps a menu item passes it here instead of calling openPlusMenu and tapping
    // afterwards: re-enabling sync between the two taps is what raced the Android looper (see
    // BrowseChannelsScreen.open). The pre-tap checks stay synchronized, as they were before that window.
    openPlusMenu = async (afterMenuOpen?: () => Promise<void>) => {
        await dismissKnownModals(2);
        await this.toBeVisible();
        await waitForElementToExist(this.headerPlusButton, timeouts.HALF_MIN);

        const open = async () => {
            let plusTapError: unknown;
            /* eslint-disable no-await-in-loop -- retry plus-button tap while transition overlay clears */
            for (let i = 0; i < 3; i++) {
                try {
                    await this.headerPlusButton.tap();
                    plusTapError = undefined;
                    break;
                } catch (err) {
                    plusTapError = err;

                    // A native Alert.alert dims the whole screen and swallows this tap --
                    // "Removed from channel" is raised asynchronously by a WebSocket
                    // user_removed event, so it can land between dismissKnownModals() above and
                    // this tap. dismissKnownModals only reaches testID-based RN modals, never a
                    // UIAlertController, so the alert never clears on its own and retrying the
                    // tap by itself can only fail again (MM-T5725_1 failed with
                    // "Hit: <UIView ... _alertControllerDimmingViewColor>"). Clear the blocker,
                    // then let the loop retry. Only on the failure path, so the happy path pays
                    // nothing.
                    await Alert.dismissChannelRemoveOrArchiveAlert();
                    await wait(timeouts.ONE_SEC);
                }
            }
            /* eslint-enable no-await-in-loop */
            if (plusTapError) {
                throw plusTapError;
            }
            await wait(timeouts.ONE_SEC);

            // Android: menu items mount before they pass the 15% visibility threshold.
            await waitForElementToExist(this.openDirectMessageItem, timeouts.TEN_SEC);
            await afterMenuOpen?.();
        };

        // Depth-counted, so a caller that is already inside withSynchronizationDisabled keeps sync off too.
        if (isAndroid()) {
            await withSynchronizationDisabled(open);
        } else {
            await open();
        }
    };

    draftsButton = {
        toBeVisible: async () => {
            await waitFor(element(by.id(this.testID.draftbuttonListScreen))).toBeVisible().withTimeout(timeouts.ONE_SEC);
        },
        toNotBeVisible: async () => {
            await waitFor(element(by.id(this.testID.draftbuttonListScreen))).not.toBeVisible().withTimeout(timeouts.ONE_SEC);
        },
        tap: async () => {
            await element(by.id(this.testID.draftbuttonListScreen)).tap();
        },
    };

    getDraftChannelInfo = () => {
        return element(by.id(this.testID.draftChannelInfo));
    };
}

const channelListScreen = new ChannelListScreen();
export default channelListScreen;
