// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import Autocomplete from '@components/autocomplete';
import {useServerUrl} from '@context/server';
import {useAutocompleteDefaultAnimatedValues} from '@hooks/autocomplete';
import {useDefaultHeaderHeight} from '@hooks/header';
import {useFetchRenderPermissions} from '@hooks/render_permissions';

import Archived from './archived';
import DraftHandler from './draft_handler';
import ReadOnly from './read_only';

import type {AvailableScreens} from '@typings/screens/navigation';

const AUTOCOMPLETE_ADJUST = -5;
const AUTOCOMPLETE_PROVIDERS = {user: true, channel: true, emoji: true, slash: true};
const AUTOCOMPLETE_PROVIDERS_NO_SLASH = {...AUTOCOMPLETE_PROVIDERS, slash: false};

type Props = {
    testID?: string;
    canOnlyReply: boolean;
    canPost: boolean;
    canRunSlashCommands: boolean;
    channelId: string;
    channelIsArchived?: boolean;
    channelIsReadOnly: boolean;
    deactivatedChannel: boolean;
    files?: FileInfo[];
    isSearch?: boolean;
    message?: string;
    rootId?: string;
    containerHeight: number;
    isChannelScreen: boolean;
    canShowPostPriority?: boolean;
    location: AvailableScreens;
    onPostCreated?: (postId: string) => void;
    portalName?: string;
    writeDenied: boolean;
}

function PostDraft({
    testID,
    canOnlyReply,
    canPost,
    canRunSlashCommands,
    channelId,
    channelIsArchived,
    channelIsReadOnly,
    deactivatedChannel,
    files,
    isSearch,
    message = '',
    rootId = '',
    containerHeight,
    isChannelScreen,
    canShowPostPriority,
    location,
    onPostCreated,
    portalName,
    writeDenied,
}: Props) {
    const [value, setValue] = useState(message);
    const [cursorPosition, setCursorPosition] = useState(message.length);
    const [postInputTop, setPostInputTop] = useState(0);
    const [isFocused, setIsFocused] = useState(false);
    const headerHeight = useDefaultHeaderHeight();
    const serverUrl = useServerUrl();
    const {bottom} = useSafeAreaInsets();

    // Above the read-only return, so a locked composer keeps revalidating and unlocks once the policy
    // is lifted. No decision can unlock an archived or deactivated channel.
    useFetchRenderPermissions(channelIsArchived || deactivatedChannel ? undefined : channelId);

    // Update draft in case we switch channels or threads
    useEffect(() => {
        setValue(message);
        setCursorPosition(message.length);

        // message is intentionally excluded — including it would reset the input on every parent re-render,
        // overwriting what the user is currently typing. We only want to reset when switching channels/threads.
        //eslint-disable-next-line react-hooks/exhaustive-deps
    }, [channelId, rootId]);

    const autocompletePosition = (postInputTop - bottom) + AUTOCOMPLETE_ADJUST;
    const autocompleteAvailableSpace = containerHeight - autocompletePosition - (isChannelScreen ? headerHeight : 0);
    const [animatedAutocompletePosition, animatedAutocompleteAvailableSpace] = useAutocompleteDefaultAnimatedValues(autocompletePosition, autocompleteAvailableSpace);

    if (channelIsArchived || deactivatedChannel) {
        const archivedTestID = `${testID}.archived`;

        return (
            <Archived
                testID={archivedTestID}
                deactivated={deactivatedChannel}
                location={location}
            />
        );
    }

    if (channelIsReadOnly || !canPost) {
        const readOnlyTestID = `${testID}.read_only`;

        return (
            <ReadOnly
                testID={readOnlyTestID}
                writeDenied={writeDenied}
                canOnlyReply={canOnlyReply && !channelIsReadOnly}
            />
        );
    }

    const draftHandler = (
        <DraftHandler
            testID={testID}
            channelId={channelId}
            cursorPosition={cursorPosition}
            files={files}
            rootId={rootId}
            canShowPostPriority={canShowPostPriority}
            updateCursorPosition={setCursorPosition}
            updatePostInputTop={setPostInputTop}
            updateValue={setValue}
            value={value}
            setIsFocused={setIsFocused}
            onPostCreated={onPostCreated}
            location={location}
        />
    );

    const autoComplete = isFocused ? (
        <Autocomplete
            position={animatedAutocompletePosition}
            updateValue={setValue}
            rootId={rootId}
            channelId={channelId}
            cursorPosition={cursorPosition}
            value={value}
            isSearch={isSearch}
            shouldDirectlyReact={!Boolean(files?.length)}
            availableSpace={animatedAutocompleteAvailableSpace}
            serverUrl={serverUrl}
            usePortal={true}
            portalName={portalName}
            autocompleteProviders={canRunSlashCommands ? AUTOCOMPLETE_PROVIDERS : AUTOCOMPLETE_PROVIDERS_NO_SLASH}
        />
    ) : null;

    return (
        <>
            {draftHandler}
            {autoComplete}
        </>
    );
}

export default PostDraft;
