// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Action names registered by the server for render-time decisions (renderableABACActions,
// server/channels/app/access_control_decision.go). Adding an action here is all the client needs:
// decisions are requested in discovery mode, so every registered action comes back in one request.
export const RenderPermissionAction = {
    ChannelManagementAccess: 'channel_management_access',
    ChannelReadAccess: 'channel_read_access',
    ChannelWriteAccess: 'channel_write_access',
    UploadFileAttachment: 'upload_file_attachment',
    CreateBurnOnReadPost: 'create_burn_on_read_post',
} as const;
export type RenderPermissionActionName = typeof RenderPermissionAction[keyof typeof RenderPermissionAction];

export const RENDER_PERMISSION_RESOURCE_CHANNEL = 'channel';

// Direct and group message actions, evaluated against the system permission resource (type 'permission',
// empty id) rather than a channel: one decision per action covers every conversation unless a rule reads
// the other people in it (server app/dm_gm_access.go). In a DM or GM, the channel resource's channel access
// actions are answered through them, for that conversation.
export const DmGmAction = {
    Start: 'dm_gm_start',
    ReadAccess: 'dm_gm_read_access',
    WriteAccess: 'dm_gm_write_access',
} as const;
export type DmGmActionName = typeof DmGmAction[keyof typeof DmGmAction];
export const DM_GM_ACTIONS: string[] = Object.values(DmGmAction);

export const RENDER_PERMISSION_RESOURCE_PERMISSION = 'permission';

// The permission policy action the server sanitizes post file metadata under, which the client acts on
// through redaction rather than a render decision.
export const DOWNLOAD_FILE_ATTACHMENT_ACTION = 'download_file_attachment';
