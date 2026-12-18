// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {bottomSheet} from '@screens/navigation';

import PostAttributesSheet from './index';

// The sheet grows with its content up to the larger point, and scrolls past it.
const SNAP_POINTS = [1, '60%', '90%'];

/** Opens the Attributes sheet of a post: every value in full, read only. */
export function showPostAttributesSheet(postId: string) {
    const renderContent = () => (
        <PostAttributesSheet postId={postId}/>
    );

    bottomSheet(renderContent, SNAP_POINTS);
}
