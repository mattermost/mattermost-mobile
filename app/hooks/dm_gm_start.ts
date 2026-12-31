// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useEffect, useState} from 'react';

import {getDmGmStartDenial} from '@actions/remote/dm_gm_access';
import {useServerUrl} from '@context/server';
import DmGmAccessStore, {getRecipientKey} from '@store/dm_gm_access_store';

import type {StartDenial} from '@utils/dm_gm_start';

const increment = (value: number) => value + 1;

type CheckResult = {
    key: string;
    denial?: StartDenial;
};

/**
 * Why the user can't open a direct or group message with these people, if they can't: checked while
 * enabled, debounced so a selection still changing asks once, and again when the session's decisions
 * change. An answer for other people than the current ones is never returned.
 */
export function useDmGmStartDenial(otherUserIds: string[], enabled: boolean, debounceMs = 0): StartDenial | undefined {
    const serverUrl = useServerUrl();
    const key = enabled && otherUserIds.length ? getRecipientKey(otherUserIds) : '';
    const [result, setResult] = useState<CheckResult>();

    // Any change to the session's decisions, a policy change among them, asks again.
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        const subscription = DmGmAccessStore.observeEntry(serverUrl).subscribe(() => setRevision(increment));
        return () => subscription.unsubscribe();
    }, [serverUrl]);

    useEffect(() => {
        if (!key) {
            return undefined;
        }

        let cancelled = false;
        const timer = setTimeout(async () => {
            const denial = await getDmGmStartDenial(serverUrl, key.split(','));
            if (!cancelled) {
                setResult({key, denial});
            }
        }, debounceMs);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [serverUrl, key, debounceMs, revision]);

    return result?.key === key ? result.denial : undefined;
}
