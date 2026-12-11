// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Mirrors server/public/model/access_control_decision.go.

type RenderPermissionDecision = {
    allowed: boolean;

    // False when the server could not evaluate the action; the caller's default applies.
    evaluated: boolean;

    // Set only when a fail-closed action was denied because evaluation failed, never on a policy deny.
    reason?: string;

    // Set on a direct and group message action when a rule reads the other people in the conversation and
    // the request named none: allowed then reflects the rest of the rules, and each conversation has its
    // own answer.
    depends_on_other_users?: boolean;
};

type ActionSearchResource = {
    type: string;
    id: string;
};

// Whom a direct and group message decision is about: the people a new conversation would be with, or an
// existing conversation. Exactly one is set; only valid on the system permission resource.
type ActionSearchContext = {
    other_user_ids?: string[];
    channel_id?: string;
};

type ActionSearchRequest = {
    resource: ActionSearchResource;

    // Omitted for discovery mode: the server evaluates every action it registers for the resource type.
    actions?: string[];
    context?: ActionSearchContext;
};

type ActionSearchResponse = {
    resource: ActionSearchResource;

    // Permitted actions only, in AuthZEN form.
    results: Array<{action: {name: string}}>;

    // Every evaluated action, allowed or not.
    decisions: Record<string, RenderPermissionDecision>;
};
