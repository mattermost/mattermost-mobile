// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Pressable, View} from 'react-native';

import {resyncPostAttributeOptions} from '@actions/remote/post_attributes';
import {fetchMissingProfilesByIds} from '@actions/remote/user';
import AttributeChip from '@components/attribute_chip';
import {Screens} from '@constants';
import {useKeyboardState} from '@context/keyboard_state';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {usePreventDoubleTap} from '@hooks/utils';
import {navigateToScreen} from '@screens/navigation';
import {showPostAttributesSheet} from '@screens/post_attributes/show';
import {buildPostAttributeChips, getPostAttributeUserIds, getPostAttributeVisibility} from '@utils/post_attributes';

import PostAttributeChip from './post_attribute_chip';

import type UserModel from '@typings/database/models/servers/user';
import type {ResolvedChannelAttribute} from '@utils/channel_attributes';

const messages = defineMessages({
    unavailable: {
        id: 'mobile.post_attributes.unavailable',
        defaultMessage: 'Attributes unavailable',
    },
    more: {
        id: 'mobile.post_attributes.more',
        defaultMessage: '+{count}',
    },
    moreValues: {
        id: 'mobile.post_attributes.more_values',
        defaultMessage: '{first} + {count} more',
    },
    openHint: {
        id: 'mobile.post_attributes.open_hint',
        defaultMessage: 'Opens the attributes of this post',
    },
});

// One line: what doesn't fit is the "+N" chip, and a single long chip truncates. The body already
// leaves 2 above the row and 10 below it, so only 2 is added above, to sit 4 under the header.
const rowStyle = {
    flexDirection: 'row',
    gap: 4,
    marginTop: 2,
} as const;

const pressedStyle = {opacity: 0.72} as const;

// Same delay as the post itself, which the row covers.
const LONG_PRESS_DELAY = 200;

// The overflow count never gives up width to the chips.
const moreStyle = {flexShrink: 0} as const;

type Props = {
    postId: string;
    location: string;
    showAddReaction?: boolean;
    enabled: boolean;

    // The server could not load the post's values: they are not shown, since the ones we hold may be stale.
    unavailable: boolean;
    attributes: ResolvedChannelAttribute[];
    userInfo: {users: UserModel[]; teammateNameDisplay: string};
};

const PostAttributes = ({postId, location, showAddReaction = true, enabled, unavailable, attributes, userInfo}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const serverUrl = useServerUrl();
    const {users, teammateNameDisplay} = userInfo;
    const {blurAndDismissKeyboard} = useKeyboardState();

    const formatMore = useCallback((first: string, count: number) => intl.formatMessage(messages.moreValues, {first, count}), [intl]);

    const {all, visible, hiddenCount} = useMemo(() => buildPostAttributeChips(attributes, {
        theme,
        users,
        locale: intl.locale,
        teammateNameDisplay,
        formatMore,
    }), [attributes, theme, users, intl.locale, teammateNameDisplay, formatMore]);

    // Hidden fields show nowhere, so their users and options are never looked up.
    const shownAttributes = useMemo(() => attributes.filter((attribute) => getPostAttributeVisibility(attribute.field) !== 'hidden'), [attributes]);

    // Profiles of the users the values name that we don't hold yet.
    const missingUserIds = useMemo(() => {
        const known = new Set(users.map((user) => user.id));
        return getPostAttributeUserIds(shownAttributes).filter((id) => !known.has(id));
    }, [shownAttributes, users]);
    const missingUserIdsKey = missingUserIds.join(',');
    useEffect(() => {
        if (enabled && missingUserIds.length) {
            fetchMissingProfilesByIds(serverUrl, missingUserIds);
        }

        // missingUserIdsKey stands for missingUserIds: the array is new on every change of attributes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, serverUrl, missingUserIdsKey]);

    // A value that names an option the stored fields don't have means they are stale.
    useEffect(() => {
        if (!enabled) {
            return;
        }
        const unresolved = shownAttributes.flatMap((attribute) => (
            attribute.unresolvedOptionIds?.length ? [{fieldId: attribute.field.id, optionIds: attribute.unresolvedOptionIds}] : []
        ));
        if (unresolved.length) {
            resyncPostAttributeOptions(serverUrl, unresolved);
        }
    }, [enabled, shownAttributes, serverUrl]);

    const openAttributes = usePreventDoubleTap(useCallback(() => {
        showPostAttributesSheet(postId);
    }, [postId]));

    // The row sits inside the post, which opens the post options on a long press. Pressing the
    // row takes the touch from the post, so it opens them itself.
    const openPostOptions = useCallback(async () => {
        await blurAndDismissKeyboard();
        navigateToScreen(Screens.POST_OPTIONS, {sourceScreen: location, postId, showAddReaction});
    }, [blurAndDismissKeyboard, location, postId, showAddReaction]);

    // The label lists every chip, the ones behind "+N" included.
    const accessibilityLabel = useMemo(() => all.map((chip) => `${chip.label}: ${chip.text}`).join(', '), [all]);

    if (!enabled) {
        return null;
    }

    // Plain text: there is nothing to open, and the post's own long press must keep working on it.
    if (unavailable) {
        return (
            <View
                style={rowStyle}
                testID={`post_attributes.${postId}`}
            >
                <AttributeChip
                    label=''
                    value={intl.formatMessage(messages.unavailable)}
                    announceLabel={false}
                    variant='post'
                    testID={`post_attributes.${postId}.unavailable`}
                />
            </View>
        );
    }

    if (!visible.length) {
        return null;
    }

    return (
        <Pressable
            onPress={openAttributes}
            onLongPress={openPostOptions}
            delayLongPress={LONG_PRESS_DELAY}
            style={({pressed}) => [rowStyle, pressed && pressedStyle]}
            accessibilityRole='button'
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={intl.formatMessage(messages.openHint)}
            testID={`post_attributes.${postId}`}
        >
            {visible.map((chip) => (
                <PostAttributeChip
                    key={chip.fieldId}
                    chip={chip}
                    testID={`post_attributes.${postId}.chip.${chip.fieldId}`}
                />
            ))}
            {hiddenCount > 0 && (
                <View style={moreStyle}>
                    <AttributeChip
                        label=''
                        value={intl.formatMessage(messages.more, {count: hiddenCount})}
                        announceLabel={false}
                        variant='post'
                        testID={`post_attributes.${postId}.more`}
                    />
                </View>
            )}
        </Pressable>
    );
};

export default PostAttributes;
