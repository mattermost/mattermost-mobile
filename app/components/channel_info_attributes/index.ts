// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {withDatabase, withObservables} from '@nozbe/watermelondb/react';
import {combineLatest, of as of$} from 'rxjs';
import {distinctUntilChanged, map, shareReplay, switchMap} from 'rxjs/operators';

import ChannelInfoAttributes from '@components/channel_info_attributes/channel_info_attributes';
import {observeChannelAttributePermissions, observeFixableMissingChannelAttributes} from '@queries/servers/channel_attributes';
import {observeChannelAttributesEnabled, observeResolvedChannelAttributes} from '@queries/servers/properties';
import {
    channelInfoAttributesSignature,
    selectAddableChannelAttributes,
    selectChannelInfoAttributes,
    type ChannelAttributeField,
    type ResolvedChannelAttribute,
} from '@utils/channel_attributes';

import type {WithDatabaseArgs} from '@typings/database/database';

type Props = WithDatabaseArgs & {
    channelId: string;
    focusFieldId?: string;
}

const EMPTY: ResolvedChannelAttribute[] = [];

const toFieldIds = (fields: ChannelAttributeField[]) => new Set(fields.map((field) => field.id));

const enhanced = withObservables(['channelId'], ({channelId, database}: Props) => {
    const permissions = observeChannelAttributePermissions(database, channelId);

    // Listed by role, not display config: an attribute hidden from the info panel still needs
    // a row here so a channel admin can edit its value. Shared so the rows and Add attribute
    // read one subscription to the attributes query.
    const sections = combineLatest([
        observeChannelAttributesEnabled(database).pipe(
            switchMap((enabled) => (enabled ? observeResolvedChannelAttributes(database, channelId) : of$(EMPTY))),
        ),
        permissions,
    ]).pipe(

        // Snapshot; see resolvedAttributesSignature.
        map(([resolved, perms]) => {
            const listed = selectChannelInfoAttributes(resolved, perms);
            const addable = selectAddableChannelAttributes(resolved, perms);
            return {
                listed,
                addable,
                listedSignature: channelInfoAttributesSignature(listed),
                addableSignature: channelInfoAttributesSignature(addable),
            };
        }),
        shareReplay({bufferSize: 1, refCount: true}),
    );

    const attributes = sections.pipe(
        distinctUntilChanged((a, b) => a.listedSignature === b.listedSignature),
        map(({listed}) => listed),
    );
    const addableAttributes = sections.pipe(
        distinctUntilChanged((a, b) => a.addableSignature === b.addableSignature),
        map(({addable}) => addable),
    );

    const missingFieldIds = observeFixableMissingChannelAttributes(database, channelId).pipe(
        map(toFieldIds),
    );

    return {attributes, addableAttributes, permissions, missingFieldIds};
});

export default withDatabase(enhanced(ChannelInfoAttributes));
