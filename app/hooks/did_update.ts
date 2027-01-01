// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useRef, useEffect, type EffectCallback, type DependencyList} from 'react';

function useDidUpdate(callback: EffectCallback, deps?: DependencyList) {
    const hasMount = useRef(false);

    useEffect(() => {
        if (hasMount.current) {
            return callback();
        }
        hasMount.current = true;
        return undefined;

    // The dependencies should be provided by the caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
}

export default useDidUpdate;
