// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {of as of$} from 'rxjs';
import {distinctUntilChanged, switchMap} from 'rxjs/operators';

import {POST_ATTRIBUTE_SURFACES} from '@constants/post_attributes';
import {observePostAttributesEnabled, observePostAttributesUnavailable, observePostAttributeUserInfo, observeResolvedPostAttributes} from '@queries/servers/properties';
import {getPostAttributeUserIds} from '@utils/post_attributes';

import PostAttributes from './post_attributes';

import type {WithDatabaseArgs} from '@typings/database/database';
import type PostModel from '@typings/database/models/servers/post';
import type {ResolvedChannelAttribute} from '@utils/channel_attributes';

type OwnProps = WithDatabaseArgs & {
    post: PostModel;
    location: string;
    showAddReaction?: boolean;
};

const NO_ATTRIBUTES: ResolvedChannelAttribute[] = [];

const enhance = withObservables(['post', 'location'], ({post, location, database}: OwnProps) => {
    // Posts on screens the server doesn't hydrate show nothing, and observe nothing.
    const enabled = POST_ATTRIBUTE_SURFACES.has(location) ? observePostAttributesEnabled(database) : of$(false);

    const attributes = enabled.pipe(
        switchMap((isEnabled) => (isEnabled ? observeResolvedPostAttributes(database, post.id) : of$(NO_ATTRIBUTES))),
    );

    const unavailable = enabled.pipe(
        switchMap((isEnabled) => (isEnabled ? observePostAttributesUnavailable(post) : of$(false))),
        distinctUntilChanged(),
    );

    const userInfo = attributes.pipe(switchMap((resolved) => observePostAttributeUserInfo(database, getPostAttributeUserIds(resolved))));

    return {
        postId: of$(post.id),
        enabled,
        unavailable,
        attributes,
        userInfo,
    };
});

export default withDatabase(enhance(PostAttributes));
