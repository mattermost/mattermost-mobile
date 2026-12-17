// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {combineLatest, of as of$} from 'rxjs';
import {distinctUntilChanged, map, switchMap} from 'rxjs/operators';

import {POST_ATTRIBUTE_SURFACES} from '@constants/post_attributes';
import {observePostAttributesEnabled, observeResolvedPostAttributes} from '@queries/servers/properties';
import {queryUsersById, observeTeammateNameDisplay} from '@queries/servers/user';
import {getPostAttributeUserIds} from '@utils/post_attributes';

import PostAttributes from './post_attributes';

import type {Database} from '@nozbe/watermelondb';
import type {WithDatabaseArgs} from '@typings/database/database';
import type PostModel from '@typings/database/models/servers/post';
import type UserModel from '@typings/database/models/servers/user';
import type {ResolvedChannelAttribute} from '@utils/channel_attributes';

type OwnProps = WithDatabaseArgs & {
    post: PostModel;
    location: string;
};

const NO_ATTRIBUTES: ResolvedChannelAttribute[] = [];
const NO_USERS = {users: [] as UserModel[], teammateNameDisplay: ''};

const observeUserInfo = (database: Database, attributes: ResolvedChannelAttribute[]) => {
    const ids = getPostAttributeUserIds(attributes);
    if (!ids.length) {
        return of$(NO_USERS);
    }

    return combineLatest([
        queryUsersById(database, ids).observeWithColumns(['username', 'first_name', 'last_name', 'nickname']),
        observeTeammateNameDisplay(database),
    ]).pipe(map(([users, teammateNameDisplay]) => ({users, teammateNameDisplay})));
};

const observeUnavailable = (post: PostModel) => post.observe().pipe(map((p) => p.metadata?.property_values_unavailable === true));

const enhance = withObservables(['post', 'location'], ({post, location, database}: OwnProps) => {
    // Posts on screens the server doesn't hydrate show nothing, and observe nothing.
    const enabled = POST_ATTRIBUTE_SURFACES.has(location) ? observePostAttributesEnabled(database) : of$(false);

    const attributes = enabled.pipe(
        switchMap((isEnabled) => (isEnabled ? observeResolvedPostAttributes(database, post.id) : of$(NO_ATTRIBUTES))),
    );

    const unavailable = enabled.pipe(
        switchMap((isEnabled) => (isEnabled ? observeUnavailable(post) : of$(false))),
        distinctUntilChanged(),
    );

    const userInfo = attributes.pipe(switchMap((resolved) => observeUserInfo(database, resolved)));

    return {
        postId: of$(post.id),
        enabled,
        unavailable,
        attributes,
        userInfo,
    };
});

export default withDatabase(enhance(PostAttributes));
