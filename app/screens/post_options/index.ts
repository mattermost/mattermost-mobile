// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {combineLatest, of as of$, Observable} from 'rxjs';
import {combineLatestWith, distinctUntilChanged, switchMap} from 'rxjs/operators';

import {Permissions, Post, Screens} from '@constants';
import {RenderPermissionAction} from '@constants/access_control';
import {AppBindingLocations} from '@constants/apps';
import {MAX_ALLOWED_REACTIONS} from '@constants/emoji';
import {POST_ATTRIBUTE_SURFACES} from '@constants/post_attributes';
import {withServerUrl} from '@context/server';
import {DEFAULT_LOCALE} from '@i18n';
import AppsManager from '@managers/apps_manager';
import {observeChannel, observeIsReadOnlyChannel, observeIsChannelAutotranslated, observeChannelInfo} from '@queries/servers/channel';
import {observePost, observePostSaved} from '@queries/servers/post';
import {observePostHasAttributesToShow} from '@queries/servers/properties';
import {observeReactionsForPost} from '@queries/servers/reaction';
import {observeChannelActionDenied} from '@queries/servers/render_permissions';
import {observeCanPostInChannel, observeIsChannelRestricted, observePermissionForChannel, observePermissionForPost} from '@queries/servers/role';
import {observeConfigIntValue, observeConfigValue, observeLicense} from '@queries/servers/system';
import {observeIsCRTEnabled, observeThreadById} from '@queries/servers/thread';
import {observeCurrentUser} from '@queries/servers/user';
import {isBoRPost, isOwnBoRPost, isUnrevealedBoRPost} from '@utils/bor';
import {toMilliseconds} from '@utils/datetime';
import {isMinimumServerVersion} from '@utils/helpers';
import {getPostTranslation, isFromWebhook, isSystemMessage} from '@utils/post';
import {getPostIdsForCombinedUserActivityPost} from '@utils/post_list';

import PostOptions from './post_options';

import type {Database} from '@nozbe/watermelondb';
import type {WithDatabaseArgs} from '@typings/database/database';
import type ChannelModel from '@typings/database/models/servers/channel';
import type PostModel from '@typings/database/models/servers/post';
import type ReactionModel from '@typings/database/models/servers/reaction';
import type UserModel from '@typings/database/models/servers/user';
import type {AvailableScreens} from '@typings/screens/navigation';

export type PostOptionsProps = {
    postId?: string;
    post?: Post;
    sourceScreen: AvailableScreens;
    showAddReaction: boolean;
    serverUrl: string;
}

type EnhancedProps = WithDatabaseArgs & {
    combinedPost?: Post | PostModel;
    post: PostModel;
    showAddReaction: boolean;
    sourceScreen: AvailableScreens;
}

const observeCanEditPost = (database: Database, isOwner: boolean, post: PostModel, postEditTimeLimit: number, isLicensed: boolean, channel: ChannelModel, user: UserModel) => {
    if (!post || isSystemMessage(post)) {
        return of$(false);
    }

    if (isLicensed && postEditTimeLimit !== -1) {
        const timeLeft = (post.createAt + toMilliseconds({seconds: postEditTimeLimit})) - Date.now();
        if (timeLeft <= 0) {
            return of$(false);
        }
    }

    return observePermissionForChannel(database, channel, user, Permissions.EDIT_POST, false).pipe(switchMap((v) => {
        if (!v || isOwner) {
            return of$(v);
        }
        return observePermissionForChannel(database, channel, user, Permissions.EDIT_OTHERS_POSTS, false);
    }));
};

const withPost = withObservables([], ({post, postId, database}: {post?: Post; postId?: string} & WithDatabaseArgs) => {
    let id: string | undefined;
    let combinedPost: Observable<Post | PostModel | undefined> = of$(undefined);
    if (post?.type === Post.POST_TYPES.COMBINED_USER_ACTIVITY && post.props?.system_post_ids) {
        const systemPostIds = getPostIdsForCombinedUserActivityPost(post.id);
        const systemPostId = systemPostIds?.pop();
        if (systemPostId) {
            id = systemPostId;
        }
        combinedPost = of$(post);
    }

    if (postId) {
        id = postId;
    }

    const thePost = id ? observePost(database, id) : of$(undefined);
    return {
        combinedPost,
        post: thePost,
    };
});

const enhanced = withObservables([], ({combinedPost, post, showAddReaction, sourceScreen, database, serverUrl}: EnhancedProps & {serverUrl: string}) => {
    const channel = observeChannel(database, post.channelId);
    const channelInfo = observeChannelInfo(database, post.channelId);
    const channelIsArchived = channel.pipe(switchMap((ch: ChannelModel) => of$(ch.deleteAt !== 0)));
    const currentUser = observeCurrentUser(database);
    const isLicensed = observeLicense(database).pipe(switchMap((lcs) => of$(lcs?.IsLicensed === 'true')));
    const allowEditPost = observeConfigValue(database, 'AllowEditPost');
    const serverVersion = observeConfigValue(database, 'Version');
    const postEditTimeLimit = observeConfigIntValue(database, 'PostEditTimeLimit', -1);
    const bindings = AppsManager.observeBindings(serverUrl, AppBindingLocations.POST_MENU_ITEM);
    const borPost = isBoRPost(post);

    const canPostPermission = combineLatest([channel, currentUser]).pipe(switchMap(([c, u]) => observePermissionForChannel(database, c, u, Permissions.CREATE_POST, false)));
    const canReplyPermission = combineLatest([channel, currentUser]).pipe(switchMap(([c, u]) => observeCanPostInChannel(database, c, u, true, false)));
    const isRestrictedMember = observeIsChannelRestricted(database, post.channelId);
    const hasAddReactionPermission = currentUser.pipe(switchMap((u) => observePermissionForPost(database, post, u, Permissions.ADD_REACTION, true)));
    const canDeletePostPermission = currentUser.pipe(switchMap((u) => {
        const isOwner = post.userId === u?.id;
        return observePermissionForPost(database, post, u, isOwner ? Permissions.DELETE_POST : Permissions.DELETE_OTHERS_POSTS, false);
    }));

    const channelIsReadOnly = observeIsReadOnlyChannel(database, post.channelId);

    const isUnderMaxAllowedReactions = observeReactionsForPost(database, post.id).pipe(
        // eslint-disable-next-line max-nested-callbacks
        switchMap((reactions: ReactionModel[]) => of$(new Set(reactions.map((r) => r.emojiName)).size < MAX_ALLOWED_REACTIONS)),
    );

    const canEditUntil = combineLatest([isLicensed, allowEditPost, postEditTimeLimit, serverVersion, channelIsArchived, channelIsReadOnly]).pipe(
        switchMap(([ls, alw, limit, semVer, isArchived, isReadOnly]) => {
            if (!isArchived && !isReadOnly && ls && ((alw === Permissions.ALLOW_EDIT_POST_TIME_LIMIT && !isMinimumServerVersion(semVer || '', 6)) || (limit !== -1))) {
                return of$(post.createAt + (limit * (1000)));
            }
            return of$(-1);
        }),
    );

    const canReply = borPost ? of$(false) : combineLatest([channelIsArchived, channelIsReadOnly, canReplyPermission]).pipe(switchMap(([isArchived, isReadOnly, canReplyInChannel]) => {
        return of$(!isArchived && !isReadOnly && sourceScreen !== Screens.THREAD && !isSystemMessage(post) && canReplyInChannel);
    }));

    // The server refuses pinning under a write access policy, which no permission covers.
    const writeDenied = observeChannelActionDenied(database, serverUrl, post.channelId, RenderPermissionAction.ChannelWriteAccess);

    // A restricted member can only pin when they can also create posts.
    const canPin = borPost ? of$(false) : combineLatest([channelIsArchived, channelIsReadOnly, writeDenied, isRestrictedMember, canPostPermission]).pipe(switchMap(([isArchived, isReadOnly, isWriteDenied, isRestricted, canCreatePost]) => {
        return of$(!isSystemMessage(post) && !isArchived && !isReadOnly && !isWriteDenied && (!isRestricted || canCreatePost));
    }));

    const isSaved = observePostSaved(database, post.id, serverUrl);

    const canEdit = borPost ? of$(false) : combineLatest([postEditTimeLimit, isLicensed, channel, currentUser, channelIsArchived, channelIsReadOnly, canEditUntil, canReplyPermission]).pipe(
        switchMap(([lt, ls, c, u, isArchived, isReadOnly, until, canPostInChannel]) => {
            const isOwner = u?.id === post.userId;
            const canEditPostPermission = (c && u) ? observeCanEditPost(database, isOwner, post, lt, ls, c, u) : of$(false);
            const timeNotReached = (until === -1) || (until > Date.now());
            return canEditPostPermission.pipe(
                // eslint-disable-next-line max-nested-callbacks
                switchMap((canEditPost) => of$(canEditPost && !isArchived && !isReadOnly && timeNotReached && canPostInChannel)),
            );
        }),
    );

    const canMarkAsUnread = combineLatest([currentUser, channelIsArchived]).pipe(
        switchMap(([user, isArchived]) => of$(
            !isArchived && (
                (user?.id !== post.userId && !isSystemMessage(post)) || isFromWebhook(post)
            ),
        )),
    );

    const canAddReaction = combineLatest([hasAddReactionPermission, channelIsReadOnly, isUnderMaxAllowedReactions, channelIsArchived, currentUser]).pipe(
        switchMap(([permission, readOnly, maxAllowed, isArchived, user]) => {
            // Can't react on unrevealed BoR posts of other users
            const preventBoRReaction = isUnrevealedBoRPost(post) && post.userId !== user?.id;
            return of$(!isSystemMessage(post) && permission && !readOnly && !isArchived && maxAllowed && showAddReaction && !preventBoRReaction);
        }),
    );

    const canDelete = combineLatest([canDeletePostPermission, channelIsArchived, channelIsReadOnly, canReplyPermission, currentUser]).pipe(switchMap(([permission, isArchived, isReadOnly, canPostInChannel, user]) => {
        const canDeleteBoRPost = borPost ? post.userId === user?.id : true;
        return of$(permission && !isArchived && !isReadOnly && canPostInChannel && canDeleteBoRPost);
    }));

    const thread = observeIsCRTEnabled(database).pipe(
        switchMap((enabled) => (enabled ? observeThreadById(database, post.id) : of$(undefined))),
    );

    // The server hydrates values only on the screens that show chips.
    const canShowAttributes = POST_ATTRIBUTE_SURFACES.has(sourceScreen) ? observePostHasAttributesToShow(database, post) : of$(false);

    const canViewTranslation = observeIsChannelAutotranslated(database, post.channelId).pipe(
        combineLatestWith(currentUser),
        switchMap(([isAutotranslated, user]) => {
            const translation = getPostTranslation(post, user?.locale || DEFAULT_LOCALE);
            return of$(isAutotranslated && post.type === '' && translation?.state === 'ready');
        }),
        distinctUntilChanged(),
    );

    const showBoRReadReceipts = combineLatest([currentUser]).pipe(
        switchMap(([user]) => {
            return of$(isOwnBoRPost(post, user?.id));
        }),
    );

    const borReceiptData = combineLatest([channelInfo]).pipe(
        switchMap(([info]) => {
            const revealedCount = post.metadata?.recipients?.length || 0;
            const totalRecipients = info ? Math.max(0, info.memberCount - 1) : 0;

            return of$({
                revealedCount,
                totalRecipients,
            });
        }),
    );

    return {
        canMarkAsUnread,
        canAddReaction,
        canShowAttributes,
        canDelete,
        canReply,
        canPin,
        combinedPost: of$(combinedPost),
        isSaved,
        canEdit,
        canViewTranslation,
        post,
        thread,
        bindings,
        isBoRPost: of$(borPost),
        showBoRReadReceipts,
        borReceiptData,
        currentUser,
    };
});

export default withDatabase(withPost(withServerUrl(enhanced(PostOptions))));
