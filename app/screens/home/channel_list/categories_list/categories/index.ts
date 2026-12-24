// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {switchMap, combineLatestWith, map} from 'rxjs/operators';

import {DEFAULT_LOCALE} from '@i18n';
import {observeDmGmReadDeniedEverywhere} from '@queries/servers/render_permissions';
import {observeCurrentTeamId, observeOnlyUnreads} from '@queries/servers/system';
import {observeCurrentUser} from '@queries/servers/user';

import Categories from './categories';
import {observeFlattenedCategories} from './helpers/observe_flattened_categories';

import type {WithDatabaseArgs} from '@typings/database/database';

type Props = WithDatabaseArgs & {
    isTablet: boolean;
};

const enhanced = withObservables(['isTablet'], ({database, isTablet}: Props) => {
    const currentTeamId = observeCurrentTeamId(database);
    const currentUser = observeCurrentUser(database);
    const onlyUnreads = observeOnlyUnreads(database);

    // Subscribed outside the switch: tearing down its last subscriber when the unread filter is toggled
    // removes system-table observers while WatermelonDB is notifying them, and the notification then skips
    // the onlyUnreads subscriber below, leaving the list with the wrong filter.
    const dmGmHidden = observeDmGmReadDeniedEverywhere(database);

    const categoriesData = currentUser.pipe(
        combineLatestWith(onlyUnreads, currentTeamId, dmGmHidden),
        switchMap(([user, isOnlyUnreads, teamId, isDmGmHidden]) => {
            return observeFlattenedCategories(
                database,
                user?.id || '',
                user?.locale || DEFAULT_LOCALE,
                isTablet,
                isOnlyUnreads,
                teamId,
                isDmGmHidden,
            );
        }),
    );

    const flattenedItems = categoriesData.pipe(map((data) => data.items));
    const unreadChannelIds = categoriesData.pipe(map((data) => data.unreadChannelIds));

    return {
        flattenedItems,
        unreadChannelIds,
        onlyUnreads,
        currentTeamId,
    };
});

export default withDatabase(enhanced(Categories));
