// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DeviceEventEmitter} from 'react-native';
import {BehaviorSubject} from 'rxjs';
import {distinctUntilChanged, map} from 'rxjs/operators';

import {Events} from '@constants';
import {CLASSIFICATION_BANNER_CACHE_TTL, CLASSIFICATION_BANNER_FAILURE_BACKOFF} from '@constants/classification';
import {getDefaultThemeByAppearance} from '@context/theme';
import {toMilliseconds} from '@utils/datetime';

const TIME_TO_CLEAR_WEBSOCKET_ACTIONS = toMilliseconds({seconds: 30});
const TIME_TO_CLEAR_RECENTLY_UNSAVED_SAVED_POSTS = toMilliseconds({minutes: 2});
const POST_ATTRIBUTE_TOUCHED_TTL = toMilliseconds({minutes: 5});
const POST_ATTRIBUTE_TOUCHED_MAX_ENTRIES = 200;

export type PendingChannelAccessChecks = {
    teamIds: Set<string>;
    channelIds: Set<string>;
};

class EphemeralStoreSingleton {
    private themeSubject = new BehaviorSubject<Theme>(getDefaultThemeByAppearance());
    creatingChannel = false;
    creatingDMorGMTeammates: string[] = [];

    noticeShown = new Set<string>();

    private pushProxyVerification: {[serverUrl: string]: string | undefined} = {};
    private canJoinOtherTeams: {[serverUrl: string]: BehaviorSubject<boolean>} = {};

    private loadingMessagesForChannel: {[serverUrl: string]: Set<string>} = {};

    private websocketEditingPost: {[serverUrl: string]: {[id: string]: {post: Post; timeout: NodeJS.Timeout} | undefined} | undefined} = {};
    private websocketRemovingPost: {[serverUrl: string]: Set<string> | undefined} = {};
    private recentlyUnsavedSavedPosts: {[serverUrl: string]: {[postId: string]: NodeJS.Timeout} | undefined} = {};
    private recentlyUnsavedSavedPostsState: {[serverUrl: string]: BehaviorSubject<Set<string>> | undefined} = {};
    private recentlyUnsavedSavedPostSubjects: {[serverUrl: string]: {[postId: string]: BehaviorSubject<boolean>} | undefined} = {};

    // As of today, the server sends a duplicated event to add the user to the team.
    // If we do not handle this, this ends up showing some errors in the database, apart
    // of the extra computation time. We use this to track the events that are being handled
    // and make sure we only handle one.
    private addingTeam = new Set<string>();
    private joiningChannels = new Set<string>();
    private leavingChannels = new Set<string>();
    private archivingChannels = new Set<string>();
    private convertingChannels = new Set<string>();
    private switchingToChannel = new Set<string>();
    private acknowledgingPost = new Set<string>();
    private unacknowledgingPost = new Set<string>();
    private currentThreadId = '';
    private currentChannelOldestVisibleCreateAt: number | undefined = undefined;
    private currentFileViewerPostId = '';
    private currentPlaybookRunId = '';
    private notificationTapped = false;
    private enablingCRT = false;

    // There are some corner cases where the react context is not loaded (and therefore
    // launch will be called) but the notification callbacks are registered. This is used
    // so the notification is processed only once (preferably on launch).
    private processingNotification = '';

    // This is used to track the channels that have their playbooks synced with the server.
    // This is used to avoid fetching the playbooks for the same channel multiple times.
    // It is cleared any time the connection with the server is lost.
    private channelPlaybooksSynced: {[serverUrl: string]: Set<string>} = {};

    private managedCategoryPropertyIds: {[serverUrl: string]: {groupId: string; fieldId: string} | undefined} = {};

    // Track when the classification banner fields were last fetched per server, so
    // the global banner can skip redundant fetches within the TTL. In-memory only
    // (cleared on app restart) and cleared per server on logout.
    private classificationBannerFetchedAt: {[serverUrl: string]: number | undefined} = {};

    private classificationBannerFailedAt: {[serverUrl: string]: number | undefined} = {};

    // Track classification option ids we've already forced a field refresh for, so an
    // option that is genuinely gone server-side does not trigger an infinite re-fetch loop.
    private classificationFieldSyncAttempted: {[serverUrl: string]: Set<string>} = {};

    // Channels whose attribute values have been fetched from the server at least
    // once. The missing-value indicators wait for it, so they never judge a
    // channel before its values are in the database. Kept across reconnects.
    private channelAttributeValuesSynced: {[serverUrl: string]: BehaviorSubject<Set<string>>} = {};

    // Channels whose attribute values are known to be current, so a repeated
    // channel switch does not refetch. Values stay fresh afterwards via websocket
    // events; the set is dropped when the connection drops.
    private channelAttributeValuesFresh: {[serverUrl: string]: Set<string>} = {};

    // Channels whose newest page of posts was fetched this session, carrying their attribute values.
    // A since fetch skips posts whose values changed without moving update_at, so a channel not in
    // the set fetches that page once; the set is cleared on reconnect and when post attributes turn on.
    private postAttributeValuesSynced: {[serverUrl: string]: Set<string>} = {};

    // When a websocket event last wrote a post's attribute values, by client time. A post
    // fetch that started before that time must not apply its (older) values. Only recent
    // entries matter, since a request does not outlive them; see markPostAttributeValuesTouched.
    private postAttributeValuesTouchedAt: {[serverUrl: string]: Map<string, number>} = {};

    // When a websocket event cleared every value of a field, by client time. The event names
    // no posts, so a post fetch that started before it drops its values of that field instead.
    private propertyFieldValuesClearedAt: {[serverUrl: string]: Map<string, number>} = {};

    // Permalink previews whose linked post fetch already ran, keyed per server. Cleared on logout:
    // keys embed the redaction epoch, which restarts from the same values once the database is
    // recreated, so a previous session's entry could block a fetch for the next one.
    private linkedPostFetchAttempts: {[serverUrl: string]: Set<string>} = {};

    // Channel access checks waiting for the server's next run (see @actions/remote/channel_access).
    // Cleared on logout, so a previous session's checks are not run for the next one.
    private pendingChannelAccessChecks: {[serverUrl: string]: PendingChannelAccessChecks} = {};

    // Track how many translations are being executed at the same time on the channel.
    // We limit this to avoid overwhelming the device.
    private runningTranslations = new Set<string>();

    // Add-server candidate secret before a session exists (not safe in Expo Router params).
    private pendingPreauthSecrets: {[serverUrl: string]: string | undefined} = {};
    private silentLogouts = new Set<string>();

    addRunningTranslation = (postId: string) => {
        this.runningTranslations.add(postId);
    };

    removeRunningTranslation = (postId: string) => {
        this.runningTranslations.delete(postId);
    };

    totalRunningTranslations = () => {
        return this.runningTranslations.size;
    };

    // Track files that have been rejected by plugins (transient state)
    // Maps file ID to rejection reason
    private rejectedFiles = new Map<string, string>();

    // Last viewable-items map emitted by each post list, keyed by location. ITEM_IN_VIEWPORT is
    // fire-and-forget, so a subtree that mounts after the emit has no other way to learn it is on
    // screen. Kept per location because several lists can be mounted at once (a thread over a
    // channel) and a single shared map would let one list erase another's entries.
    private viewableItems: {[location: string]: Record<string, boolean>} = {};

    setProcessingNotification = (v: string) => {
        this.processingNotification = v;
    };
    getProcessingNotification = () => this.processingNotification;

    addLoadingMessagesForChannel = (serverUrl: string, channelId: string) => {
        if (!this.loadingMessagesForChannel[serverUrl]) {
            this.loadingMessagesForChannel[serverUrl] = new Set();
        }

        DeviceEventEmitter.emit(Events.LOADING_CHANNEL_POSTS, {serverUrl, channelId, value: true});
        this.loadingMessagesForChannel[serverUrl].add(channelId);
    };

    stopLoadingMessagesForChannel = (serverUrl: string, channelId: string) => {
        DeviceEventEmitter.emit(Events.LOADING_CHANNEL_POSTS, {serverUrl, channelId, value: false});
        this.loadingMessagesForChannel[serverUrl]?.delete(channelId);
    };

    isLoadingMessagesForChannel = (serverUrl: string, channelId: string) => {
        return Boolean(this.loadingMessagesForChannel[serverUrl]?.has(channelId));
    };

    // Ephemeral control for out of order websocket events
    addEditingPost = (serverUrl: string, post: Post) => {
        if (this.websocketRemovingPost[serverUrl]?.has(post.id)) {
            return;
        }

        const lastEdit = this.websocketEditingPost[serverUrl]?.[post.id];
        if (lastEdit && post.edit_at < lastEdit.post.update_at) {
            return;
        }

        if (!this.websocketEditingPost[serverUrl]) {
            this.websocketEditingPost[serverUrl] = {};
        }
        const serverEditing = this.websocketEditingPost[serverUrl]!;

        if (lastEdit?.timeout) {
            clearTimeout(lastEdit.timeout);
        }

        const timeout = setTimeout(() => {
            delete serverEditing[post.id];
        }, TIME_TO_CLEAR_WEBSOCKET_ACTIONS);

        serverEditing[post.id] = {post, timeout};
    };

    addRemovingPost = (serverUrl: string, postId: string) => {
        if (this.websocketRemovingPost[serverUrl]?.has(postId)) {
            return;
        }

        if (this.websocketEditingPost[serverUrl]?.[postId]) {
            clearTimeout(this.websocketEditingPost[serverUrl]![postId]!.timeout);
            delete this.websocketEditingPost[serverUrl]![postId];
        }

        if (!this.websocketRemovingPost[serverUrl]) {
            this.websocketRemovingPost[serverUrl] = new Set();
        }

        setTimeout(() => {
            this.websocketRemovingPost[serverUrl]?.delete(postId);
        }, TIME_TO_CLEAR_WEBSOCKET_ACTIONS);

        this.websocketRemovingPost[serverUrl]?.add(postId);
    };

    getLastPostWebsocketEvent = (serverUrl: string, postId: string) => {
        if (this.websocketRemovingPost[serverUrl]?.has(postId)) {
            return {deleted: true, post: undefined};
        }

        if (this.websocketEditingPost[serverUrl]?.[postId]) {
            return {deleted: false, post: this.websocketEditingPost[serverUrl]![postId]!.post};
        }

        return undefined;
    };

    getRecentlyUnsavedSavedPostSubject = (serverUrl: string, postId: string) => {
        if (!this.recentlyUnsavedSavedPostSubjects[serverUrl]) {
            this.recentlyUnsavedSavedPostSubjects[serverUrl] = {};
        }

        const serverSubjects = this.recentlyUnsavedSavedPostSubjects[serverUrl]!;
        if (!serverSubjects[postId]) {
            serverSubjects[postId] = new BehaviorSubject(false);
        }

        return serverSubjects[postId]!;
    };

    observeRecentlyUnsavedSavedPost = (serverUrl: string, postId: string) => {
        return this.getRecentlyUnsavedSavedPostSubject(serverUrl, postId).asObservable();
    };

    getRecentlyUnsavedSavedPostsSubject = (serverUrl: string) => {
        if (!this.recentlyUnsavedSavedPostsState[serverUrl]) {
            this.recentlyUnsavedSavedPostsState[serverUrl] = new BehaviorSubject(new Set());
        }

        return this.recentlyUnsavedSavedPostsState[serverUrl]!;
    };

    observeRecentlyUnsavedSavedPosts = (serverUrl: string) => {
        return this.getRecentlyUnsavedSavedPostsSubject(serverUrl).asObservable();
    };

    addRecentlyUnsavedSavedPost = (serverUrl: string, postId: string) => {
        if (!this.recentlyUnsavedSavedPosts[serverUrl]) {
            this.recentlyUnsavedSavedPosts[serverUrl] = {};
        }

        const serverPosts = this.recentlyUnsavedSavedPosts[serverUrl]!;
        const subject = this.getRecentlyUnsavedSavedPostSubject(serverUrl, postId);
        const stateSubject = this.getRecentlyUnsavedSavedPostsSubject(serverUrl);
        const existingTimeout = serverPosts[postId];
        if (existingTimeout) {
            clearTimeout(existingTimeout);
        }

        subject.next(true);
        stateSubject.next(new Set([...stateSubject.value, postId]));
        serverPosts[postId] = setTimeout(() => {
            subject.next(false);
            const nextState = new Set(stateSubject.value);
            nextState.delete(postId);
            stateSubject.next(nextState);
            this.removeRecentlyUnsavedSavedPostSubject(serverUrl, postId);
            delete serverPosts[postId];
            if (!Object.keys(serverPosts).length) {
                delete this.recentlyUnsavedSavedPosts[serverUrl];
            }
        }, TIME_TO_CLEAR_RECENTLY_UNSAVED_SAVED_POSTS);
    };

    private removeRecentlyUnsavedSavedPostSubject = (serverUrl: string, postId: string) => {
        const serverSubjects = this.recentlyUnsavedSavedPostSubjects[serverUrl];
        if (!serverSubjects?.[postId]) {
            return;
        }

        serverSubjects[postId]!.complete();
        delete serverSubjects[postId];
        if (!Object.keys(serverSubjects).length) {
            delete this.recentlyUnsavedSavedPostSubjects[serverUrl];
        }
    };

    clearRecentlyUnsavedSavedPost = (serverUrl: string, postId: string) => {
        this.recentlyUnsavedSavedPostSubjects[serverUrl]?.[postId]?.next(false);
        const stateSubject = this.recentlyUnsavedSavedPostsState[serverUrl];
        if (stateSubject?.value.has(postId)) {
            const nextState = new Set(stateSubject.value);
            nextState.delete(postId);
            stateSubject.next(nextState);
        }

        const timeout = this.recentlyUnsavedSavedPosts[serverUrl]?.[postId];
        if (timeout) {
            clearTimeout(timeout);
            delete this.recentlyUnsavedSavedPosts[serverUrl]![postId];
            if (!Object.keys(this.recentlyUnsavedSavedPosts[serverUrl]!).length) {
                delete this.recentlyUnsavedSavedPosts[serverUrl];
            }
        }

        this.removeRecentlyUnsavedSavedPostSubject(serverUrl, postId);
    };

    isRecentlyUnsavedSavedPost = (serverUrl: string, postId: string) => {
        return Boolean(this.recentlyUnsavedSavedPosts[serverUrl]?.[postId]);
    };

    // Ephemeral control when (un)archiving a channel locally
    addArchivingChannel = (channelId: string) => {
        this.archivingChannels.add(channelId);
    };

    isArchivingChannel = (channelId: string) => {
        return this.archivingChannels.has(channelId);
    };

    removeArchivingChannel = (channelId: string) => {
        this.archivingChannels.delete(channelId);
    };

    // Ephemeral control when converting a channel to private locally
    addConvertingChannel = (channelId: string) => {
        this.convertingChannels.add(channelId);
    };

    isConvertingChannel = (channelId: string) => {
        return this.convertingChannels.has(channelId);
    };

    removeConvertingChannel = (channelId: string) => {
        this.convertingChannels.delete(channelId);
    };

    // Ephemeral control when leaving a channel locally
    addLeavingChannel = (channelId: string) => {
        this.leavingChannels.add(channelId);
    };

    isLeavingChannel = (channelId: string) => {
        return this.leavingChannels.has(channelId);
    };

    removeLeavingChannel = (channelId: string) => {
        this.leavingChannels.delete(channelId);
    };

    // Ephemeral control when joining a channel locally
    addJoiningChannel = (channelId: string) => {
        this.joiningChannels.add(channelId);
    };

    isJoiningChannel = (channelId: string) => {
        return this.joiningChannels.has(channelId);
    };

    removeJoiningChannel = (channelId: string) => {
        this.joiningChannels.delete(channelId);
    };

    // Ephemeral control when adding a team locally
    startAddingToTeam = (teamId: string) => {
        this.addingTeam.add(teamId);
    };

    finishAddingToTeam = (teamId: string) => {
        this.addingTeam.delete(teamId);
    };

    isAddingToTeam = (teamId: string) => {
        return this.addingTeam.has(teamId);
    };

    // Ephemeral for push proxy state
    setPushProxyVerificationState = (serverUrl: string, state: string) => {
        this.pushProxyVerification[serverUrl] = state;
    };

    getPushProxyVerificationState = (serverUrl: string) => {
        return this.pushProxyVerification[serverUrl];
    };

    // Ephemeral for the last viewed thread
    getCurrentThreadId = () => {
        return this.currentThreadId;
    };

    setCurrentThreadId = (id: string) => {
        this.currentThreadId = id;
    };

    getCurrentChannelOldestVisibleCreateAt = () => this.currentChannelOldestVisibleCreateAt;
    setCurrentChannelOldestVisibleCreateAt = (value: number | undefined) => {
        this.currentChannelOldestVisibleCreateAt = value;
    };

    // Protects the backing post from eviction while a file viewer is open.
    getCurrentFileViewerPostId = () => this.currentFileViewerPostId;
    setCurrentFileViewerPostId = (id: string) => {
        this.currentFileViewerPostId = id;
    };
    clearCurrentFileViewerPostId = () => {
        this.currentFileViewerPostId = '';
    };

    // Protects the viewed playbook run from rolling cache eviction.
    getCurrentPlaybookRunId = () => this.currentPlaybookRunId;
    setCurrentPlaybookRunId = (id: string) => {
        this.currentPlaybookRunId = id;
    };

    // Ephemeral control when (un)archiving a channel locally
    addSwitchingToChannel = (channelId: string) => {
        this.switchingToChannel.add(channelId);
    };

    isSwitchingToChannel = (channelId: string) => {
        return this.switchingToChannel.has(channelId);
    };

    removeSwitchingToChannel = (channelId: string) => {
        this.switchingToChannel.delete(channelId);
    };

    setEnablingCRT = (value: boolean) => {
        this.enablingCRT = value;
    };

    isEnablingCRT = () => {
        return this.enablingCRT;
    };

    private getCanJoinOtherTeamsSubject = (serverUrl: string) => {
        if (!this.canJoinOtherTeams[serverUrl]) {
            this.canJoinOtherTeams[serverUrl] = new BehaviorSubject(false);
        }

        return this.canJoinOtherTeams[serverUrl];
    };

    observeCanJoinOtherTeams = (serverUrl: string) => {
        return this.getCanJoinOtherTeamsSubject(serverUrl).asObservable();
    };

    setCanJoinOtherTeams = (serverUrl: string, value: boolean) => {
        this.getCanJoinOtherTeamsSubject(serverUrl).next(value);
    };

    setNotificationTapped = (value: boolean) => {
        this.notificationTapped = value;
    };

    wasNotificationTapped = () => {
        return this.notificationTapped;
    };

    setAcknowledgingPost = (postId: string) => {
        this.acknowledgingPost.add(postId);
    };

    unsetAcknowledgingPost = (postId: string) => {
        this.acknowledgingPost.delete(postId);
    };

    isAcknowledgingPost = (postId: string) => {
        return this.acknowledgingPost.has(postId);
    };

    setUnacknowledgingPost = (postId: string) => {
        this.unacknowledgingPost.add(postId);
    };

    unsetUnacknowledgingPost = (postId: string) => {
        this.unacknowledgingPost.delete(postId);
    };

    isUnacknowledgingPost = (postId: string) => {
        return this.unacknowledgingPost.has(postId);
    };

    getChannelPlaybooksSynced = (serverUrl: string, channelId: string) => {
        return this.channelPlaybooksSynced[serverUrl]?.has(channelId) ?? false;
    };

    setChannelPlaybooksSynced = (serverUrl: string, channelId: string) => {
        if (!this.channelPlaybooksSynced[serverUrl]) {
            this.channelPlaybooksSynced[serverUrl] = new Set();
        }
        this.channelPlaybooksSynced[serverUrl]?.add(channelId);
    };

    unsetChannelPlaybooksSynced = (serverUrl: string, channelId: string) => {
        this.channelPlaybooksSynced[serverUrl]?.delete(channelId);
    };

    clearChannelPlaybooksSynced = (serverUrl: string) => {
        delete this.channelPlaybooksSynced[serverUrl];
    };

    observeTheme = () => {
        return this.themeSubject.asObservable();
    };

    setTheme = (theme: Theme) => {
        this.themeSubject.next(theme);
    };

    getTheme = () => {
        return this.themeSubject.value;
    };

    getManagedCategoryPropertyIds = (serverUrl: string) => {
        return this.managedCategoryPropertyIds[serverUrl];
    };

    setManagedCategoryPropertyIds = (serverUrl: string, ids: {groupId: string; fieldId: string}) => {
        this.managedCategoryPropertyIds[serverUrl] = ids;
    };

    clearManagedCategoryPropertyIds = (serverUrl: string) => {
        delete this.managedCategoryPropertyIds[serverUrl];
    };

    // Ephemeral cache for the classification banner fields fetch
    shouldFetchClassificationBanner = (serverUrl: string) => {
        const failedAt = this.classificationBannerFailedAt[serverUrl];
        if (failedAt !== undefined && Date.now() - failedAt < CLASSIFICATION_BANNER_FAILURE_BACKOFF) {
            return false;
        }

        const ts = this.classificationBannerFetchedAt[serverUrl];
        if (ts === undefined) {
            return true;
        }
        return Date.now() - ts >= CLASSIFICATION_BANNER_CACHE_TTL;
    };

    setClassificationBannerFetched = (serverUrl: string) => {
        this.classificationBannerFetchedAt[serverUrl] = Date.now();
        delete this.classificationBannerFailedAt[serverUrl];
    };

    setClassificationBannerFailed = (serverUrl: string) => {
        this.classificationBannerFailedAt[serverUrl] = Date.now();
        delete this.classificationBannerFetchedAt[serverUrl];
    };

    getClassificationFieldSyncAttempted = (serverUrl: string, optionId: string) => {
        return this.classificationFieldSyncAttempted[serverUrl]?.has(optionId) ?? false;
    };

    setClassificationFieldSyncAttempted = (serverUrl: string, optionId: string) => {
        if (!this.classificationFieldSyncAttempted[serverUrl]) {
            this.classificationFieldSyncAttempted[serverUrl] = new Set();
        }
        this.classificationFieldSyncAttempted[serverUrl]?.add(optionId);
    };

    clearClassificationCache = (serverUrl: string) => {
        delete this.classificationBannerFetchedAt[serverUrl];
        delete this.classificationBannerFailedAt[serverUrl];
        delete this.classificationFieldSyncAttempted[serverUrl];
    };

    private getChannelAttributeValuesSyncedSubject = (serverUrl: string) => {
        if (!this.channelAttributeValuesSynced[serverUrl]) {
            this.channelAttributeValuesSynced[serverUrl] = new BehaviorSubject(new Set());
        }
        return this.channelAttributeValuesSynced[serverUrl];
    };

    getChannelAttributeValuesSynced = (serverUrl: string, channelId: string) => {
        return this.channelAttributeValuesFresh[serverUrl]?.has(channelId) ?? false;
    };

    observeChannelAttributeValuesSynced = (serverUrl: string, channelId: string) => {
        return this.getChannelAttributeValuesSyncedSubject(serverUrl).pipe(
            map((synced) => synced.has(channelId)),
            distinctUntilChanged(),
        );
    };

    setChannelAttributeValuesSynced = (serverUrl: string, channelId: string) => {
        if (!this.channelAttributeValuesFresh[serverUrl]) {
            this.channelAttributeValuesFresh[serverUrl] = new Set();
        }
        this.channelAttributeValuesFresh[serverUrl].add(channelId);

        const subject = this.getChannelAttributeValuesSyncedSubject(serverUrl);
        if (!subject.value.has(channelId)) {
            subject.next(new Set(subject.value).add(channelId));
        }
    };

    unsetChannelAttributeValuesSynced = (serverUrl: string, channelId: string) => {
        this.channelAttributeValuesFresh[serverUrl]?.delete(channelId);
        const subject = this.channelAttributeValuesSynced[serverUrl];
        if (subject?.value.has(channelId)) {
            const next = new Set(subject.value);
            next.delete(channelId);
            subject.next(next);
        }
    };

    // Emits an empty set rather than dropping the subject, so open observers see the reset.
    clearChannelAttributeValuesSynced = (serverUrl: string) => {
        delete this.channelAttributeValuesFresh[serverUrl];
        this.channelAttributeValuesSynced[serverUrl]?.next(new Set());
    };

    // Makes the next fetch for every channel go to the server, without telling
    // observers the values are gone: the database still holds the last ones.
    markChannelAttributeValuesStale = (serverUrl: string) => {
        delete this.channelAttributeValuesFresh[serverUrl];
    };

    getPostAttributeValuesSynced = (serverUrl: string, channelId: string) => {
        return this.postAttributeValuesSynced[serverUrl]?.has(channelId) ?? false;
    };

    setPostAttributeValuesSynced = (serverUrl: string, channelId: string) => {
        if (!this.postAttributeValuesSynced[serverUrl]) {
            this.postAttributeValuesSynced[serverUrl] = new Set();
        }
        this.postAttributeValuesSynced[serverUrl].add(channelId);
    };

    clearPostAttributeValuesSynced = (serverUrl: string) => {
        delete this.postAttributeValuesSynced[serverUrl];
    };

    markPostAttributeValuesTouched = (serverUrl: string, postId: string) => {
        const now = Date.now();
        if (!this.postAttributeValuesTouchedAt[serverUrl]) {
            this.postAttributeValuesTouchedAt[serverUrl] = new Map();
        }
        const touched = this.postAttributeValuesTouchedAt[serverUrl];
        touched.set(postId, now);

        // Drop what no request in flight can still be older than, so the map does not grow
        // with every post whose values ever changed.
        if (touched.size > POST_ATTRIBUTE_TOUCHED_MAX_ENTRIES) {
            for (const [id, at] of touched) {
                if (now - at > POST_ATTRIBUTE_TOUCHED_TTL) {
                    touched.delete(id);
                }
            }
        }
    };

    getPostAttributeValuesTouchedAt = (serverUrl: string, postId: string) => {
        return this.postAttributeValuesTouchedAt[serverUrl]?.get(postId) ?? 0;
    };

    markPropertyFieldValuesCleared = (serverUrl: string, fieldId: string) => {
        const now = Date.now();
        if (!this.propertyFieldValuesClearedAt[serverUrl]) {
            this.propertyFieldValuesClearedAt[serverUrl] = new Map();
        }
        const cleared = this.propertyFieldValuesClearedAt[serverUrl];
        for (const [id, at] of cleared) {
            if (now - at > POST_ATTRIBUTE_TOUCHED_TTL) {
                cleared.delete(id);
            }
        }
        cleared.set(fieldId, now);
    };

    getPropertyFieldValuesClearedAt = (serverUrl: string, fieldId: string) => {
        return this.propertyFieldValuesClearedAt[serverUrl]?.get(fieldId) ?? 0;
    };

    /**
     * A check for handlePosts: whether a post's values were written by a websocket event
     * at or after `requestedAt`, the client time a post fetch started. Given a field id, it
     * also says whether that field's values were all cleared since then.
     */
    createPostAttributeValuesTouchedCheck = (serverUrl: string, requestedAt: number) => {
        return (postId: string, fieldId?: string) => this.getPostAttributeValuesTouchedAt(serverUrl, postId) >= requestedAt ||
            (fieldId !== undefined && this.getPropertyFieldValuesClearedAt(serverUrl, fieldId) >= requestedAt);
    };

    hasLinkedPostFetchAttempt = (serverUrl: string, attemptKey: string) => {
        return this.linkedPostFetchAttempts[serverUrl]?.has(attemptKey) ?? false;
    };

    addLinkedPostFetchAttempt = (serverUrl: string, attemptKey: string) => {
        if (!this.linkedPostFetchAttempts[serverUrl]) {
            this.linkedPostFetchAttempts[serverUrl] = new Set();
        }
        this.linkedPostFetchAttempts[serverUrl]?.add(attemptKey);
    };

    removeLinkedPostFetchAttempt = (serverUrl: string, attemptKey: string) => {
        this.linkedPostFetchAttempts[serverUrl]?.delete(attemptKey);
    };

    clearLinkedPostFetchAttempts = (serverUrl: string) => {
        delete this.linkedPostFetchAttempts[serverUrl];
    };

    addPendingChannelAccessCheck = (serverUrl: string, {teamId, channelId}: {teamId?: string; channelId?: string}) => {
        if (!this.pendingChannelAccessChecks[serverUrl]) {
            this.pendingChannelAccessChecks[serverUrl] = {teamIds: new Set(), channelIds: new Set()};
        }
        const checks = this.pendingChannelAccessChecks[serverUrl];
        if (teamId) {
            checks.teamIds.add(teamId);
        }
        if (channelId) {
            checks.channelIds.add(channelId);
        }
    };

    // Returns the server's pending checks and removes them, so checks added meanwhile wait for the next run.
    takePendingChannelAccessChecks = (serverUrl: string): PendingChannelAccessChecks | undefined => {
        const checks = this.pendingChannelAccessChecks[serverUrl];
        delete this.pendingChannelAccessChecks[serverUrl];
        return checks;
    };

    clearPendingChannelAccessChecks = (serverUrl: string) => {
        delete this.pendingChannelAccessChecks[serverUrl];
    };

    // Serializes read-modify-write property writes per server:target key, so REST reconciliation
    // and websocket writes for the same target can't interleave.
    private propertyWriteQueue: Map<string, Promise<unknown>> = new Map();

    runExclusive = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
        const previous = this.propertyWriteQueue.get(key) ?? Promise.resolve();
        const next = previous.then(fn, fn);
        const settled = next.then(() => undefined, () => undefined);
        this.propertyWriteQueue.set(key, settled);
        settled.then(() => {
            if (this.propertyWriteQueue.get(key) === settled) {
                this.propertyWriteQueue.delete(key);
            }
        });
        return next;
    };

    // Ephemeral control for rejected files
    addRejectedFile = (fileId: string, rejectionReason?: string) => {
        this.rejectedFiles.set(fileId, rejectionReason || '');

        // Emit event so components can re-render with the updated rejection status
        DeviceEventEmitter.emit(Events.FILE_REJECTED, {fileId});
    };

    isFileRejected = (fileId: string) => {
        return this.rejectedFiles.has(fileId);
    };

    getRejectionReason = (fileId: string) => {
        return this.rejectedFiles.get(fileId);
    };

    clearRejectedFiles = () => {
        this.rejectedFiles.clear();
    };

    setPendingPreauthSecret = (serverUrl: string, secret: string) => {
        this.pendingPreauthSecrets[serverUrl] = secret;
    };

    getPendingPreauthSecret = (serverUrl: string) => {
        return this.pendingPreauthSecrets[serverUrl];
    };

    clearPendingPreauthSecret = (serverUrl: string) => {
        delete this.pendingPreauthSecrets[serverUrl];
    };

    setSilentLogout = (serverUrl: string) => {
        this.silentLogouts.add(serverUrl);
    };

    isSilentLogout = (serverUrl: string) => {
        return this.silentLogouts.has(serverUrl);
    };

    clearSilentLogout = (serverUrl: string) => {
        this.silentLogouts.delete(serverUrl);
    };

    // Ephemeral control for the items currently in a post list viewport
    setViewableItems = (location: string, items: Record<string, boolean>) => {
        this.viewableItems[location] = items;
    };

    // Merges rather than replaces: a permalink preview emits only for itself, and replacing the
    // location's map would erase every sibling preview.
    addViewableItem = (location: string, key: string) => {
        this.viewableItems[location] = {...this.viewableItems[location], [key]: true};
    };

    isItemInViewPort = (key: string) => {
        return Object.values(this.viewableItems).some((items) => Boolean(items[key]));
    };

    removeViewableItems = (location: string) => {
        delete this.viewableItems[location];
    };

    clearViewableItems = () => {
        this.viewableItems = {};
    };
}

const EphemeralStore = new EphemeralStoreSingleton();
export default EphemeralStore;
