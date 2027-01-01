// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useMemo, useState} from 'react';
import {useIntl} from 'react-intl';
import {type LayoutChangeEvent, type StyleProp, View, type ViewStyle} from 'react-native';

import Files from '@components/files';
import FormattedText from '@components/formatted_text';
import JumboEmoji from '@components/jumbo_emoji';
import ErrorBoundary from '@components/markdown/error_boundary';
import {Screens} from '@constants';
import StatusUpdatePost from '@playbooks/components/status_update_post';
import {PLAYBOOKS_UPDATE_STATUS_POST_TYPE} from '@playbooks/constants/plugin';
import {isEdited as postEdited, isPostFailed, hasInteractivePostContent} from '@utils/post';
import {blendColors, makeStyleSheetFromTheme} from '@utils/theme';

import Acknowledgements from './acknowledgements';
import AddMembers from './add_members';
import Content from './content';
import Failed from './failed';
import Message from './message';
import PostAttributes from './post_attributes';
import Reactions from './reactions';
import RedactedFilesPlaceholder from './redacted_files_placeholder';
import UnverifiedFilesPlaceholder from './unverified_files_placeholder';

import type PostModel from '@typings/database/models/servers/post';
import type {SearchPattern} from '@typings/global/markdown';
import type {AvailableScreens} from '@typings/screens/navigation';

type BodyProps = {
    appsEnabled: boolean;
    mmBlocksEnabled: boolean;
    filesInfo: FileInfo[];
    hasReactions: boolean;
    isRedactionVerified: boolean;
    redactionRequiredEpoch: number;
    highlight: boolean;
    highlightReplyBar: boolean;
    isCRTEnabled?: boolean;
    isEphemeral: boolean;
    isFirstReply?: boolean;
    isJumboEmoji: boolean;
    isLastReply?: boolean;
    isPendingOrFailed: boolean;
    isPostAcknowledgementEnabled?: boolean;
    isPostAddChannelMember: boolean;
    isChannelWriteDenied: boolean;
    location: AvailableScreens;
    post: PostModel;
    searchPatterns?: SearchPattern[];
    showAddReaction?: boolean;
    theme: Theme;
    isChannelAutotranslated: boolean;
};

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        ackAndReactionsContainer: {
            flex: 1,
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignContent: 'flex-start',
        },
        messageBody: {
            paddingVertical: 2,
            gap: 10,
            flex: 1,
        },
        messageContainer: {width: '100%'},
        replyBar: {
            backgroundColor: blendColors(theme.centerChannelBg, theme.centerChannelColor, 0.1),
            marginLeft: 1,
            marginRight: 7,
            width: 3,
            flexBasis: 3,
        },
        replyBarFirst: {paddingTop: 10},
        replyBarLast: {paddingBottom: 10},
        replyMention: {
            backgroundColor: theme.mentionHighlightBg,
            opacity: 1,
        },
        message: {
            color: theme.centerChannelColor,
            fontSize: 15,
            lineHeight: 20,
        },
        messageContainerWithReplyBar: {
            flexDirection: 'row',
            width: '100%',
        },
    };
});

const Body = ({
    appsEnabled,
    mmBlocksEnabled,
    filesInfo,
    hasReactions,
    isRedactionVerified,
    redactionRequiredEpoch,
    highlight,
    highlightReplyBar,
    isCRTEnabled,
    isEphemeral,
    isFirstReply,
    isJumboEmoji,
    isLastReply,
    isPendingOrFailed,
    isPostAcknowledgementEnabled,
    isPostAddChannelMember,
    isChannelWriteDenied,
    location,
    post,
    searchPatterns,
    showAddReaction,
    theme,
    isChannelAutotranslated,
}: BodyProps) => {
    const intl = useIntl();
    const style = getStyleSheet(theme);
    const isEdited = postEdited(post);
    const isFailed = isPostFailed(post);
    const [layoutWidth, setLayoutWidth] = useState(0);
    const hasBeenDeleted = Boolean(post.deleteAt);
    let body;
    let message;

    const nBindings = Array.isArray(post.props?.app_bindings) ? post.props?.app_bindings.length : 0;
    const nAttachments = Array.isArray(post.props?.attachments) ? post.props?.attachments.length : 0;

    const isReplyPost = Boolean(post.rootId && (!isEphemeral || !hasBeenDeleted) && location !== Screens.THREAD);
    const hasContent = Boolean(
        post.metadata?.embeds?.length ||
        (appsEnabled && nBindings) ||
        hasInteractivePostContent(post, mmBlocksEnabled) ||
        (!mmBlocksEnabled && nAttachments),
    );

    const replyBarStyle = useMemo<StyleProp<ViewStyle>|undefined>(() => {
        if (!isReplyPost || (isCRTEnabled && location === Screens.PERMALINK)) {
            return undefined;
        }

        const barStyle: StyleProp<ViewStyle> = [style.replyBar];

        if (isFirstReply) {
            barStyle.push(style.replyBarFirst);
        }

        if (isLastReply) {
            barStyle.push(style.replyBarLast);
        }

        if (highlightReplyBar) {
            barStyle.push(style.replyMention);
        }

        return barStyle;
    }, [highlightReplyBar, isCRTEnabled, isFirstReply, isLastReply, isReplyPost, location, style]);

    const onLayout = useCallback((e: LayoutChangeEvent) => {
        setLayoutWidth(e.nativeEvent.layout.width);
    }, []);

    if (hasBeenDeleted) {
        body = (
            <FormattedText
                style={style.message}
                id='post_body.deleted'
                defaultMessage='(message deleted)'
            />
        );
    } else if (post.type === PLAYBOOKS_UPDATE_STATUS_POST_TYPE && post.props != null) {
        message = (
            <StatusUpdatePost
                location={location}
                post={post}
                theme={theme}
            />
        );
    } else if (isPostAddChannelMember) {
        message = (
            <AddMembers
                location={location}
                post={post}
                theme={theme}
            />
        );
    } else if (isJumboEmoji) {
        message = (
            <JumboEmoji
                baseTextStyle={style.message}
                isEdited={isEdited}
                value={post.message}
            />
        );
    } else if (post.message.length || isEdited) { // isEdited is added to handle the case where the post is edited and the message is empty
        message = (
            <Message
                highlight={highlight}
                isEdited={isEdited}
                isPendingOrFailed={isPendingOrFailed}
                isReplyPost={isReplyPost}
                layoutWidth={layoutWidth}
                location={location}
                post={post}
                searchPatterns={searchPatterns}
                theme={theme}
                isChannelAutotranslated={isChannelAutotranslated}
            />
        );
    }

    // The server refuses acknowledging under a write access policy, so the control is hidden as on the webapp.
    const acknowledgementsVisible = isPostAcknowledgementEnabled && post.metadata?.priority?.requested_ack && !isChannelWriteDenied;
    const reactionsVisible = hasReactions && showAddReaction;
    const redactedFileCount = post.metadata?.redacted_file_count ?? 0;

    // Nothing renders while the decision is stale. Pending and failed local posts are exempt: they
    // have never been through the server, so there is no decision to be behind.
    const hasAttachmentEvidence = Boolean(filesInfo.length) || redactedFileCount > 0;
    const isUnverified = hasAttachmentEvidence && !isRedactionVerified && !isPendingOrFailed;

    // The server redacts all of a post's files or none, so a count alongside stored files means the
    // store is inconsistent; the count wins.
    const showFiles = Boolean(filesInfo.length) && redactedFileCount === 0 && !isUnverified;
    const showRedactedPlaceholder = redactedFileCount > 0 && !isUnverified;

    // embeds and markdown images can appear without uploaded files.
    const hasInlineMedia = Boolean(post.metadata?.embeds?.length || post.metadata?.images);

    // keep the width current if files become hidden while the post is mounted.
    const measureBody = showFiles || hasInlineMedia || location === Screens.SAVED_MESSAGES || layoutWidth > 0;

    if (!hasBeenDeleted) {
        body = (
            <View
                style={style.messageBody}
                onLayout={measureBody ? onLayout : undefined}
            >
                <PostAttributes
                    post={post}
                    location={location}
                    showAddReaction={showAddReaction}
                />
                {message}
                {hasContent &&
                <Content
                    isReplyPost={isReplyPost}
                    layoutWidth={layoutWidth}
                    location={location}
                    mmBlocksEnabled={mmBlocksEnabled}
                    post={post}
                    theme={theme}
                />
                }
                {showFiles &&
                <Files
                    failed={isFailed}
                    filesInfo={filesInfo}
                    layoutWidth={layoutWidth}
                    location={location}
                    postId={post.id}
                    postProps={post.props ?? undefined}
                    isReplyPost={isReplyPost}
                />
                }
                {showRedactedPlaceholder && (
                    <RedactedFilesPlaceholder/>
                )}
                {isUnverified && (
                    <UnverifiedFilesPlaceholder
                        postId={post.id}
                        location={location}
                        requiredEpoch={redactionRequiredEpoch}
                    />
                )}
                {(acknowledgementsVisible || reactionsVisible) && (
                    <View style={style.ackAndReactionsContainer}>
                        {acknowledgementsVisible && (
                            <Acknowledgements
                                hasReactions={hasReactions}
                                location={location}
                                post={post}
                                theme={theme}
                            />
                        )}
                        {reactionsVisible && (
                            <Reactions
                                location={location}
                                post={post}
                                theme={theme}
                            />
                        )}
                    </View>
                )}
            </View>
        );
    }
    return (
        <ErrorBoundary
            error={intl.formatMessage({id: 'post.error', defaultMessage: 'There has been an error rendering this post.'})}
            theme={theme}
        >
            <View style={style.messageContainerWithReplyBar}>
                <View style={replyBarStyle}/>
                {body}
                {isFailed &&
                <Failed
                    post={post}
                    theme={theme}
                />
                }
            </View>
        </ErrorBoundary>
    );
};

export default Body;
