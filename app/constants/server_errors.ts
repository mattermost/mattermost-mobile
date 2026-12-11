// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

export default {
    DELETED_ROOT_POST_ERROR: 'api.post.create_post.root_id.app_error',
    TOWN_SQUARE_READ_ONLY_ERROR: 'api.post.create_post.town_square_read_only',
    PLUGIN_DISMISSED_POST_ERROR: 'plugin.message_will_be_posted.dismiss_post',
    SEND_EMAIL_WITH_DEFAULTS_ERROR: 'api.team.invite_members.unable_to_send_email_with_defaults.app_error',
    TEAM_MEMBERSHIP_DENIAL_ERROR_ID: 'api.team.add_members.user_denied',
    DUPLICATE_CHANNEL_NAME: 'store.sql_channel.save_channel.exists.app_error',
    UPLOAD_DENIED_BY_POLICY_ERROR: 'api.file.upload_file.abac_denied.app_error',
    BOR_DENIED_BY_POLICY_ERROR: 'api.post.create_post.burn_on_read.abac_denied.app_error',
    CHANNEL_ACCESS_DENIED: 'api.channel.channel_read_access.abac_denied.app_error',
    CHANNEL_WRITE_ACCESS_DENIED: 'api.channel.channel_write_access.abac_denied.app_error',
    CHANNEL_MANAGEMENT_ACCESS_DENIED: 'api.channel.channel_management_access.abac_denied.app_error',
    DM_GM_READ_ACCESS_DENIED: 'api.channel.dm_gm_read_access.abac_denied.app_error',
    DM_GM_READ_ACCESS_RECIPIENT_DENIED: 'api.channel.dm_gm_read_access.recipient_denied.app_error',
    DM_GM_WRITE_ACCESS_DENIED: 'api.channel.dm_gm_write_access.abac_denied.app_error',
    DM_GM_WRITE_ACCESS_RECIPIENT_DENIED: 'api.channel.dm_gm_write_access.recipient_denied.app_error',
    DM_GM_START_DENIED: 'api.channel.dm_gm_start.abac_denied.app_error',
    DM_GM_START_RECIPIENT_DENIED: 'api.channel.dm_gm_start.recipient_denied.app_error',
};
