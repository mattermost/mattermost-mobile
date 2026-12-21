// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {combineLatest, of as of$} from 'rxjs';
import {distinctUntilChanged, map, switchMap} from 'rxjs/operators';

import {observePost} from '@queries/servers/post';
import {
    observePostAttributesEnabled,
    observePostAttributesUnavailable,
    observePostAttributeUserInfo,
    observeResolvedPostAttributes,
} from '@queries/servers/properties';
import {getPostAttributeUserIds} from '@utils/post_attributes';

import PostAttributesSheet from './post_attributes_sheet';

import type {WithDatabaseArgs} from '@typings/database/database';
import type {ResolvedChannelAttribute} from '@utils/channel_attributes';

type OwnProps = WithDatabaseArgs & {
    postId: string;
};

const NO_ATTRIBUTES: ResolvedChannelAttribute[] = [];

const enhance = withObservables(['postId'], ({postId, database}: OwnProps) => {
    const post = observePost(database, postId);
    const enabled = observePostAttributesEnabled(database);

    // Every field the user can see, the ones without a value included.
    const attributes = enabled.pipe(
        switchMap((isEnabled) => (isEnabled ? observeResolvedPostAttributes(database, postId, true) : of$(NO_ATTRIBUTES))),
    );

    const unavailable = combineLatest([enabled, post]).pipe(
        switchMap(([isEnabled, p]) => (isEnabled && p ? observePostAttributesUnavailable(p) : of$(false))),
        distinctUntilChanged(),
    );

    const postDeleted = post.pipe(
        map((p) => !p || p.deleteAt > 0),
        distinctUntilChanged(),
    );

    const userInfo = attributes.pipe(
        switchMap((resolved) => observePostAttributeUserInfo(database, getPostAttributeUserIds(resolved))),
    );

    return {
        unavailable,
        postDeleted,
        attributes,
        userInfo,
    };
});

export default withDatabase(enhance(PostAttributesSheet));
