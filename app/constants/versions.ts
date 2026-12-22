// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

export const GM_AS_DM_VERSION = [9, 1, 0];

export const PROPERTY_FIELDS_SEARCH_VERSION = [11, 10, 0];

// First release with POST /access_control/decisions/actions/search (render-time ABAC decisions).
export const RENDER_PERMISSIONS_VERSION = [12, 0, 0];

// First release whose team channel list leaves out the channels a read-access policy denies.
export const CHANNEL_READ_ACCESS_VERSION = [12, 2, 0];

// First release with the direct and group message permission policy actions (dm_gm_start,
// dm_gm_read_access, dm_gm_write_access) and their decisions on the system permission resource.
export const DM_GM_ACCESS_VERSION = [12, 2, 0];

// First release that lets a creator set creator and everyone level channel attributes on create,
// and accepts property_values on group message conversion (mattermost/mattermost#40252, cherry-picked to 12.2 in
// mattermost/mattermost#40544).
export const PENDING_CHANNEL_ATTRIBUTES_VERSION = [12, 2, 0];

// First release whose privacy change and restore endpoints read property_values (mattermost/mattermost#40252,
// cherry-picked to 12.2 in mattermost/mattermost#40544). Older servers with the ChannelAttributesRequired flag
// drop the values while the action succeeds.
export const CHANNEL_REQUIRED_ATTRIBUTES_ACTIONS_VERSION = [12, 2, 0];

// Server version where a promoted feature flag is removed from the client config (MM-69218). Mobile
// treats the feature as always-on at or after this version, and honors the flag on older servers that
// still send it (see @queries/servers/features). One constant per flag so the pattern is easy to copy;
// each must track its own server-side removal release, and the compat shim can be deleted once
// MIN_REQUIRED_VERSION reaches it (guarded by a test in features.test.ts).
export const CHANNEL_BOOKMARKS_FLAG_REMOVED_VERSION = [11, 10, 0];
export const CUSTOM_PROFILE_ATTRIBUTES_FLAG_REMOVED_VERSION = [11, 10, 0];

export const OS_VERSION = {
    ANDROID: 'android',
    IOS: 'ios',
};

export const ANDROID_33 = 33;
