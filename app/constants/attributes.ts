// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {CHANNEL_ATTRIBUTE_OBJECT_TYPE} from '@constants/channel_attributes';
import {CLASSIFICATIONS_SYSTEM_OBJECT_TYPE} from '@constants/classification';
import {POST_ATTRIBUTE_OBJECT_TYPE} from '@constants/post_attributes';

// The PropertyField object_types the app stores from the shared access_control group:
// classification (system), channel attributes and post attributes. Used to scope
// deletions and field-event fanout to only these rows, since the group also holds
// user and session fields that belong to other features.
const OWNED_OBJECT_TYPE_LIST = [CLASSIFICATIONS_SYSTEM_OBJECT_TYPE, CHANNEL_ATTRIBUTE_OBJECT_TYPE, POST_ATTRIBUTE_OBJECT_TYPE] as const;
export type OwnedObjectType = typeof OWNED_OBJECT_TYPE_LIST[number];
export const OWNED_OBJECT_TYPES = new Set<PropertyFieldObjectType>(OWNED_OBJECT_TYPE_LIST);
