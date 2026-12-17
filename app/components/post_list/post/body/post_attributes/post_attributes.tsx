// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {View} from 'react-native';

import {resyncPostAttributeOptions} from '@actions/remote/post_attributes';
import {fetchMissingProfilesByIds} from '@actions/remote/user';
import AttributeChip from '@components/attribute_chip';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {buildPostAttributeChips, getPostAttributeUserIds} from '@utils/post_attributes';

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
});

// One line: what doesn't fit is the "+N" chip, and a single long chip truncates. The body already
// leaves 2 above the row and 10 below it, so only 2 is added above, to sit 4 under the header.
const rowStyle = {
    flexDirection: 'row',
    gap: 4,
    marginTop: 2,
} as const;

// The overflow count never gives up width to the chips.
const moreStyle = {flexShrink: 0} as const;

type Props = {
    postId: string;
    enabled: boolean;

    // The server could not load the post's values: they are not shown, since the ones we hold may be stale.
    unavailable: boolean;
    attributes: ResolvedChannelAttribute[];
    userInfo: {users: UserModel[]; teammateNameDisplay: string};
};

const PostAttributes = ({postId, enabled, unavailable, attributes, userInfo}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const serverUrl = useServerUrl();
    const {users, teammateNameDisplay} = userInfo;

    const formatMore = useCallback((first: string, count: number) => intl.formatMessage(messages.moreValues, {first, count}), [intl]);

    const {visible, hiddenCount} = useMemo(() => buildPostAttributeChips(attributes, {
        theme,
        users,
        locale: intl.locale,
        teammateNameDisplay,
        formatMore,
    }), [attributes, theme, users, intl.locale, teammateNameDisplay, formatMore]);

    // Profiles of the users the values name that we don't hold yet.
    const missingUserIds = useMemo(() => {
        const known = new Set(users.map((user) => user.id));
        return getPostAttributeUserIds(attributes).filter((id) => !known.has(id));
    }, [attributes, users]);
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
        const unresolved = attributes.
            filter((attribute) => attribute.unresolvedOptionIds?.length).
            map((attribute) => ({fieldId: attribute.field.id, optionIds: attribute.unresolvedOptionIds!}));
        if (unresolved.length) {
            resyncPostAttributeOptions(serverUrl, unresolved);
        }
    }, [enabled, attributes, serverUrl]);

    if (!enabled) {
        return null;
    }

    if (!unavailable && !visible.length) {
        return null;
    }

    return (
        <View
            style={rowStyle}
            testID={`post_attributes.${postId}`}
        >
            {unavailable ? (
                <AttributeChip
                    label=''
                    value={intl.formatMessage(messages.unavailable)}
                    announceLabel={false}
                    variant='post'
                    testID={`post_attributes.${postId}.unavailable`}
                />
            ) : (
                <>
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
                </>
            )}
        </View>
    );
};

export default PostAttributes;
