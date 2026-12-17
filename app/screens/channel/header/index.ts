// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import React from 'react';
import {combineLatest, of as of$} from 'rxjs';
import {combineLatestWith, distinctUntilChanged, map, switchMap} from 'rxjs/operators';

import {getDialablePhones, NO_PHONES} from '@calls/utils';
import {General} from '@constants';
import {DISPLAY_LABEL_HEADER} from '@constants/channel_attributes';
import {queryPlaybookRunsPerChannel} from '@playbooks/database/queries/run';
import {observeIsPlaybooksEnabled} from '@playbooks/database/queries/version';
import {observeChannel, observeChannelInfo, observeIsChannelAutotranslated} from '@queries/servers/channel';
import {observeFixableMissingChannelAttributes} from '@queries/servers/channel_attributes';
import {observeCanAddBookmarks, queryBookmarks} from '@queries/servers/channel_bookmark';
import {observeCustomProfileAttributesByUserId, observeCustomProfileFields} from '@queries/servers/custom_profile';
import {observeChannelBookmarksEnabled, observeCustomProfileAttributesEnabled} from '@queries/servers/features';
import {observeChannelAttributesEnabled, observeResolvedChannelAttributes} from '@queries/servers/properties';
import {observeConfigBooleanValue, observeCurrentTeamId, observeCurrentUserId} from '@queries/servers/system';
import {observeIsUserLanguageSupportedByAutotranslation, observeUser} from '@queries/servers/user';
import {creatableFieldsSignature, selectAttributesForAction, selectFieldsForAction, type ResolvedChannelAttribute} from '@utils/channel_attributes';
import {
    convertProfileAttributesToCustomAttributes,
    getUserCustomStatus,
    getUserIdFromChannelName,
    isBot,
    isCustomStatusExpired as checkCustomStatusIsExpired,
    isDeactivated,
    sortCustomProfileAttributes,
} from '@utils/user';

import ChannelHeader from './header';

import type {DialablePhone} from '@calls/types/calls';
import type {WithDatabaseArgs} from '@typings/database/database';

type OwnProps = {
    channelId: string;
};

const samePhones = (prev: DialablePhone[], next: DialablePhone[]) => {
    return prev.length === next.length && prev.every((phone, i) => phone.number === next[i].number && phone.label === next[i].label);
};

const NO_ATTRIBUTES: ResolvedChannelAttribute[] = [];

const enhanced = withObservables(['channelId'], ({channelId, database}: OwnProps & WithDatabaseArgs) => {
    const currentUserId = observeCurrentUserId(database);
    const teamId = observeCurrentTeamId(database);

    const channel = observeChannel(database, channelId);

    const channelType = channel.pipe(switchMap((c) => of$(c?.type)));
    const channelInfo = observeChannelInfo(database, channelId);

    const dmUser = currentUserId.pipe(
        combineLatestWith(channel),
        switchMap(([userId, c]) => {
            if (c?.type === General.DM_CHANNEL) {
                const teammateId = getUserIdFromChannelName(userId, c.name);
                return observeUser(database, teammateId);
            }

            return of$(undefined);
        }),
    );

    const isOwnDirectMessage = currentUserId.pipe(
        combineLatestWith(dmUser),
        switchMap(([userId, dm]) => of$(userId === dm?.id)),
    );

    const canCallDMUser = currentUserId.pipe(
        combineLatestWith(dmUser),
        switchMap(([userId, dm]) => of$(Boolean(dm && dm.id !== userId && !isBot(dm) && !isDeactivated(dm)))),
        distinctUntilChanged(),
    );

    const dmPhoneUserId = combineLatest([canCallDMUser, dmUser, observeCustomProfileAttributesEnabled(database)]).pipe(
        map(([canCall, dm, enabled]) => (canCall && enabled ? dm?.id : undefined)),
        distinctUntilChanged(),
    );

    const dmUserPhones = dmPhoneUserId.pipe(
        switchMap((id) => {
            if (!id) {
                return of$(NO_PHONES);
            }

            return combineLatest([observeCustomProfileFields(database), observeCustomProfileAttributesByUserId(database, id)]).pipe(
                // eslint-disable-next-line max-nested-callbacks
                map(([fields, attributes]) => getDialablePhones(convertProfileAttributesToCustomAttributes(attributes, fields, sortCustomProfileAttributes, true))),
            );
        }),
        distinctUntilChanged(samePhones),
    );

    const customStatus = dmUser.pipe(
        switchMap((dm) => of$(getUserCustomStatus(dm))),
    );

    const isCustomStatusExpired = dmUser.pipe(
        switchMap((dm) => of$(checkCustomStatusIsExpired(dm))),
    );

    const isCustomStatusEnabled = observeConfigBooleanValue(database, 'EnableCustomUserStatuses');
    const isPlaybooksEnabled = observeIsPlaybooksEnabled(database);
    const isChannelAutotranslatedBase = observeIsChannelAutotranslated(database, channelId);
    const isUserLanguageSupported = observeIsUserLanguageSupportedByAutotranslation(database);

    const isChannelAutotranslated = isChannelAutotranslatedBase.pipe(
        combineLatestWith(isUserLanguageSupported),
        switchMap(([isAutotranslated, isLanguageSupported]) => of$(isAutotranslated && isLanguageSupported)),
        distinctUntilChanged(),
    );

    // const searchTerm = channel.pipe(
    //     combineLatestWith(dmUser),
    //     switchMap(([c, dm]) => {
    //         if (c?.type === General.DM_CHANNEL) {
    //             return of$(dm ? `@${dm.username}` : '');
    //         } else if (c?.type === General.GM_CHANNEL) {
    //             return of$(`@${c.name}`);
    //         }

    //         return of$(c?.name);
    //     }),
    // );

    const displayName = channel.pipe(switchMap((c) => of$(c?.displayName)));
    const memberCount = channelInfo.pipe(
        combineLatestWith(dmUser),
        switchMap(([ci, dm]) => of$(dm ? undefined : ci?.memberCount)));
    const hasBookmarks = queryBookmarks(database, channelId).observeCount(false).pipe(
        switchMap((count) => of$(count > 0)),
        distinctUntilChanged(),
    );

    const isBookmarksEnabled = observeChannelBookmarksEnabled(database);
    const canAddBookmarks = observeCanAddBookmarks(database, channelId);

    const activeRuns = isPlaybooksEnabled.pipe(
        switchMap((enabled) => {
            if (!enabled) {
                return of$([]);
            }
            return queryPlaybookRunsPerChannel(database, channelId, false).observe();
        }),
    );
    const activeRunId = activeRuns.pipe(
        switchMap((runs) => {
            if (runs.length !== 1) {
                // if there is more than one active run, we directly go to the playbook list
                // so we don't need the id (since it is more than one)
                return of$(undefined);
            }
            return of$(runs[0].id);
        }),
    );

    // The header owns this rather than the chip component so it can tell an empty
    // set from a populated one: chips displace the member count, so an empty row
    // must not be mounted at all.
    const channelAttributes = observeChannelAttributesEnabled(database).pipe(
        switchMap((enabled) => (enabled ? observeResolvedChannelAttributes(database, channelId) : of$(NO_ATTRIBUTES))),
        map((resolved) => selectAttributesForAction(resolved, DISPLAY_LABEL_HEADER)),
    );

    return {
        canAddBookmarks,
        channelAttributes,
        missingAttributeFields: observeFixableMissingChannelAttributes(database, channelId).pipe(
            map((fields) => selectFieldsForAction(fields, DISPLAY_LABEL_HEADER)),

            // Upstream re-emits for any fixable field; only the header's own placeholders matter here.
            map((fields) => ({fields, signature: creatableFieldsSignature(fields)})),
            distinctUntilChanged((a, b) => a.signature === b.signature),
            map(({fields}) => fields),
        ),
        canCallDMUser,
        dmPhoneUserId,
        dmUserPhones,
        channelType,
        currentUserId,
        customStatus,
        displayName,
        hasBookmarks,
        isBookmarksEnabled,
        isChannelAutotranslated,
        isCustomStatusEnabled,
        isCustomStatusExpired,
        isOwnDirectMessage,
        memberCount,
        teamId,
        playbooksActiveRuns: activeRuns.pipe(switchMap((r) => of$(r.length))),
        hasPlaybookRuns: isPlaybooksEnabled.pipe(
            switchMap((enabled) => {
                if (!enabled) {
                    return of$(false);
                }
                return queryPlaybookRunsPerChannel(database, channelId).observeCount(false).pipe(
                    // eslint-disable-next-line max-nested-callbacks
                    switchMap((v) => of$(v > 0)),
                    distinctUntilChanged(),
                );
            }),
        ),
        isPlaybooksEnabled,
        activeRunId,

        // searchTerm,
    };
});

export default withDatabase(enhanced(React.memo(ChannelHeader)));
