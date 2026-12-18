// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

type Command = {
    'id': string;
    'token': string;
    'create_at': number;
    'update_at': number;
    'delete_at': number;
    'creator_id': string;
    'team_id': string;
    'trigger': string;
    'method': 'P' | 'G' | '';
    'username': string;
    'icon_url': string;
    'auto_complete': boolean;
    'auto_complete_desc': string;
    'auto_complete_hint': string;
    'display_name': string;
    'description': string;
    'url': string;
    'autocomplete_icon_data'?: string;
};

type CommandArgs = {
    channel_id: string;
    team_id: string;
    root_id?: string;
    parent_id?: string;
};

// AutocompleteSuggestion represents a single suggestion downloaded from the server.
type AutocompleteSuggestion = {
    Complete: string;
    Suggestion: string;
    Hint: string;
    Description: string;
    IconData: string;
};

type DialogSubmission = {
    url: string;
    callback_id: string;
    state: string;
    user_id: string;
    channel_id: string;
    team_id: string;
    submission: {
        [x: string]: string | string[] | boolean | number;
    };
    cancelled: boolean;
    file_ids?: string[];
};

type ExecuteDialogActionRequest = {
    url: string;
    context?: Record<string, string>;
    channel_id: string;
    team_id: string;
};

type ExecuteDialogActionResponse = {
    trigger_id?: string;
};

type DialogOption = {
    text: string;
    value: string;

    // Same values as a message attachment button's style.
    style?: string;
};

type SelectedDialogOption = DialogOption | DialogOption[] | undefined;

type SelectedDialogValue = string | string[] | undefined;

type DialogElement = {
    display_name: string;
    name: string;
    type: InteractiveDialogElementType;
    subtype?: InteractiveDialogTextSubtype | InteractiveDialogCollapsibleSubtype;
    default: string | boolean | string[];
    placeholder: string;
    help_text: string;
    optional: boolean;
    min_length: number;
    max_length: number;
    data_source: string;
    data_source_url?: string;
    options: DialogOption[];
    multiselect?: boolean;
    allow_multiple?: boolean;
    refresh?: boolean;
    label_position?: 'before' | 'after';
    matrix_config?: {
        rows: DialogOption[];
        columns: DialogOption[];
        row_selection?: 'multiple' | 'single';
    };

    // Date/DateTime fields
    min_date?: string;
    max_date?: string;
    time_interval?: number;
    datetime_config?: DateTimeConfig;

    // Action button fields
    action_button?: {
        url: string;
        context?: Record<string, string>;

        // Same values as a message attachment button's style.
        style?: string;

        // A Compass icon glyph name, e.g. "truck-outline".
        icon?: string;
    };

    // Collapsible section fields
    collapsible_config?: {
        elements?: DialogElement[];
        collapsed?: boolean;
        borderless?: boolean;

        // On a grid container, the heading over each row's actions.
        actions_label?: string;
    };
};

type InteractiveDialogConfig = {
    app_id: string;
    trigger_id: string;
    url: string;
    dialog: {
        callback_id: string;
        title: string;
        introduction_text: string;
        icon_url?: string;
        elements: DialogElement[];
        submit_label: string;
        notify_on_cancel: boolean;
        state: string;
        source_url?: string;

        // Name of a select element whose options render as submit buttons.
        submit_buttons?: string;

        // Re-fetch the dialog from source_url when a dialog opened on top of it closes.
        refresh_on_return?: boolean;
    };
};

type PostAction = {
    id?: string;
    type?: string;
    name?: string;
    disabled?: boolean;
    style?: string;
    data_source?: string;
    options?: PostActionOption[];
    default_option?: string;
    integration?: PostActionIntegration;
    cookie?: string;
};

type PostActionOption = {
    text?: string;
    value?: string;
};

type PostActionIntegration = {
    url?: string;
    context?: Record<string, any>;
}

/** `integration_format` on the do-post-action API body — identifies which format originally had the action. */
type PostActionIntegrationFormat =
    | 'attachment'
    | 'apps_binding'
    | 'block'
    | 'card'
    | 'mm_block';

type PostActionResponse = {
    status: string;
    trigger_id: string;
    goto_location?: string;
};

type InteractiveDialogElementType = 'text' | 'textarea' | 'select' | 'radio' | 'bool' | 'file' | 'date' | 'datetime' | 'action_button' | 'collapsible' | 'checkbox_group' | 'checkbox_matrix'
type InteractiveDialogTextSubtype = 'email' | 'number' | 'tel' | 'url' | 'password'

// subtype on a collapsible is a layout mode rather than an input type: 'grid'
// asks for its child sections to be laid out as rows of a table.
type InteractiveDialogCollapsibleSubtype = 'grid'
