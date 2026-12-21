// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {ACCESS_CONTROL_GROUP_NAME} from '@constants/channel_attributes';
import Screens from '@constants/screens';

// Post attributes are fields with object_type='post' in the same access_control
// group as channel attributes, holding one value per post.
export const POST_ATTRIBUTE_OBJECT_TYPE = 'post';

// Config key of the feature flag. Also needs an Enterprise Advanced licence.
export const FEATURE_FLAG_POST_ATTRIBUTES = 'FeatureFlagPostAttributes';

// The ?propertyGroup= value that asks the server to hydrate posts with their values.
export const POST_ATTRIBUTES_PROPERTY_GROUP = ACCESS_CONTROL_GROUP_NAME;

// The screens whose posts show attribute chips. The server hydrates only these lists.
export const POST_ATTRIBUTE_SURFACES = new Set<string>([Screens.CHANNEL, Screens.THREAD, Screens.PERMALINK]);

// Chips shown under a post before the rest collapse into a "+N" chip.
export const MAX_VISIBLE_POST_ATTRIBUTE_CHIPS = 3;

// A multiselect or multiuser chip with this many values or more reads "{first} + {n} more".
export const POST_ATTRIBUTE_CHIP_COUNT_THRESHOLD = 3;
