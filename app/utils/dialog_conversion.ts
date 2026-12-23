// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Dialog conversion utilities for Interactive Dialog to AppsForm migration
// Based on webapp dialog_conversion.ts from PR #31821

import {isAppSelectOption, mapDialogTypeToAppFieldType, DialogElementTypes, DialogTextSubtypes, flattenDialogElements} from './dialog_utils';

export interface ConversionContext {
    elements: DialogElement[];
}

export interface ConversionResult {
    submission: {[key: string]: string | number | boolean | string[]};
    errors: string[];
}

/**
 * Collects file IDs from FILE-type dialog elements in a converted submission.
 * Shared by the single-step (adapter) and multi-step (dialog_router) submit paths
 * so uploaded file IDs aren't dropped on either. FILE values are comma-joined IDs.
 */
export function collectFileIds(submission: {[key: string]: string}, elements: DialogElement[] = []): string[] {
    const fileIds: string[] = [];
    elements.forEach((element) => {
        if (element.type === 'file' && submission[element.name]) {
            fileIds.push(...String(submission[element.name]).split(',').map((id) => id.trim()).filter(Boolean));
        }
    });
    return [...new Set(fileIds)];
}

/** Merge FILE field values from a step into accumulated per-field state (replace, not append). */
export function mergeFileFieldValues(
    accumulated: Record<string, string>,
    submission: Record<string, string>,
    elements: DialogElement[] = [],
): Record<string, string> {
    const merged = {...accumulated};
    elements.forEach((element) => {
        if (element.type === 'file' && Object.prototype.hasOwnProperty.call(submission, element.name)) {
            merged[element.name] = submission[element.name];
        }
    });
    return merged;
}

/** Flatten per-field comma-joined FILE values into a deduplicated file_ids array. */
export function flattenFileFieldValues(byField: Record<string, string>): string[] {
    const fileIds: string[] = [];
    Object.values(byField).forEach((value) => {
        fileIds.push(...String(value).split(',').map((id) => id.trim()).filter(Boolean));
    });
    return [...new Set(fileIds)];
}

/**
 * Converts AppForm values back to legacy DialogSubmission format
 * Used when submitting converted dialogs through legacy endpoints
 */
export function convertAppFormValuesToDialogSubmission(
    values: AppFormValues,
    elements: DialogElement[],
): ConversionResult {
    const submission: {[key: string]: string | number | boolean | string[]} = {};
    const errors: string[] = [];

    // Early return if no values to process
    const valueKeys = Object.keys(values);
    if (valueKeys.length === 0) {
        return {submission, errors};
    }

    // Convert each form value back to dialog submission format
    valueKeys.forEach((fieldName) => {
        const value = values[fieldName];
        const element = elements.find((e) => e.name === fieldName);

        if (!element) {
            errors.push(`Field ${fieldName} not found in dialog elements`);
            return;
        }

        // Action buttons have no value to submit - skip them entirely
        if (element.type === DialogElementTypes.ACTION_BUTTON) {
            return;
        }

        // Convert based on field type
        switch (element.type) {
            case DialogElementTypes.TEXT:
            case DialogElementTypes.TEXTAREA:
                if (element.subtype === DialogTextSubtypes.NUMBER) {
                    // Handle empty number fields like legacy dialog - omit from submission
                    if (value === '' || value === null || value === undefined) {
                        break; // Don't include in submission
                    }
                    const numValue = Number(value);
                    submission[fieldName] = isNaN(numValue) ? String(value) : numValue;
                } else {
                    submission[fieldName] = String(value || '');
                }
                break;

            case DialogElementTypes.RADIO:
            case DialogElementTypes.SELECT:
                // Handle multiselect arrays for SELECT fields only
                if (element.type === DialogElementTypes.SELECT && element.multiselect && Array.isArray(value)) {
                    // For multiselect, extract values from AppSelectOption array and join with commas
                    const extractedValues = value.map((option) => (
                        isAppSelectOption(option) ? (option.value || '') : String(option || '')
                    )).filter((v) => v !== '');
                    submission[fieldName] = extractedValues.join(',');
                } else if (isAppSelectOption(value)) {
                    // Single AppSelectOption object
                    submission[fieldName] = String(value.value || '');
                } else {
                    // Single string value
                    submission[fieldName] = String(value || '');
                }
                break;

            case DialogElementTypes.BOOL:
                submission[fieldName] = Boolean(value);
                break;

            case DialogElementTypes.CHECKBOX_GROUP:
            case DialogElementTypes.CHECKBOX_MATRIX:
                submission[fieldName] = Array.isArray(value) ? value as string[] : [];
                break;

            case DialogElementTypes.FILE:
                // File elements store uploaded file IDs as a comma-separated string
                submission[fieldName] = String(value || '');
                break;

            default:
                submission[fieldName] = String(value || '');
        }
    });

    return {submission, errors};
}

/**
 * Converts DialogElement to AppField format
 * Used when converting dialog config to AppForm
 */
export function convertDialogElementToAppField(element: DialogElement): AppField {
    if (element.type === DialogElementTypes.COLLAPSIBLE) {
        return {
            name: element.name,
            type: 'collapsible',
            label: element.display_name,
            collapsible_config: {
                fields: element.collapsible_config?.elements?.map((e) => convertDialogElementToAppField(e)) || [],
                expanded: !element.collapsible_config?.collapsed,
                bordered: !element.collapsible_config?.borderless,

                // A grid container asks for its child sections to be laid out as
                // rows. Derived from subtype to match the webapp's own
                // conversion; see apps_form_cards.tsx.
                layout: element.subtype === 'grid' ? 'grid' : 'stacked',
                ...(element.collapsible_config?.actions_label ? {actions_label: element.collapsible_config.actions_label} : {}),
            },
        };
    }

    const appField: AppField = {
        name: element.name,
        type: mapDialogTypeToAppFieldType(element.type, element.data_source),
        is_required: !element.optional,
        label: element.display_name,
        description: element.help_text,
        position: 0, // Will be set by caller based on order
    };

    // Add type-specific properties
    if (element.type === DialogElementTypes.TEXT || element.type === DialogElementTypes.TEXTAREA) {
        appField.max_length = element.max_length;
        appField.min_length = element.min_length;
        if (element.type === DialogElementTypes.TEXTAREA) {
            appField.subtype = 'textarea';
        } else if (element.subtype) {
            appField.subtype = element.subtype;
        }
    }

    if (element.type === DialogElementTypes.RADIO || element.type === DialogElementTypes.SELECT || element.type === DialogElementTypes.CHECKBOX_GROUP) {
        appField.options = element.options?.map((option) => ({
            label: option.text,
            value: option.value,
            ...(option.style ? {style: option.style} : {}),
        }));

        // Add multiselect support for select fields
        if (element.type === DialogElementTypes.SELECT && element.multiselect) {
            appField.multiselect = element.multiselect;
        }
    }

    if (element.type === DialogElementTypes.FILE && element.allow_multiple) {
        appField.allow_multiple = true;
    }

    if (element.type === DialogElementTypes.CHECKBOX_MATRIX && element.matrix_config) {
        appField.matrix_config = {
            rows: element.matrix_config.rows.map((option) => ({label: option.text, value: option.value})),
            columns: element.matrix_config.columns.map((option) => ({label: option.text, value: option.value})),
            row_selection: element.matrix_config.row_selection ?? 'multiple',
        };
    }

    if (element.type === DialogElementTypes.CHECKBOX_GROUP) {
        appField.value = Array.isArray(element.default) ? element.default :
            String(element.default ?? '').split(',').map((token) => token.trim()).filter(Boolean);
    } else if (element.type === DialogElementTypes.CHECKBOX_MATRIX) {
        appField.value = Array.isArray(element.default) ? element.default :
            String(element.default ?? '').split(';').map((token) => token.trim()).filter(Boolean);
    } else if (element.default) {
        appField.value = element.default;
    }

    if (element.label_position === 'before' || element.label_position === 'after') {
        appField.label_position = element.label_position;
    }

    if (element.placeholder) {
        appField.hint = element.placeholder;
    }

    // Preserve datetime configuration
    if (element.type === DialogElementTypes.DATE || element.type === DialogElementTypes.DATETIME) {
        appField.min_date = element.min_date;
        appField.max_date = element.max_date;
        appField.time_interval = element.time_interval;
        appField.datetime_config = element.datetime_config;
    }

    // Field refresh should be controlled by the server-side dialog configuration
    // The server should specify which fields trigger form refresh
    appField.refresh = element.refresh;

    // Preserve action button configuration. Action buttons carry no value, so they can
    // never satisfy a required check.
    if (element.type === DialogElementTypes.ACTION_BUTTON) {
        appField.is_required = false;
        if (element.action_button) {
            appField.action_button_url = element.action_button.url;
            if (element.action_button.context) {
                appField.action_button_context = element.action_button.context;
            }
            if (element.action_button.style) {
                appField.action_button_style = element.action_button.style;
            }
            if (element.action_button.icon) {
                appField.action_button_icon = element.action_button.icon;
            }
        }
    }

    return appField;
}

/**
 * Converts InteractiveDialogConfig to AppForm
 */
export function convertDialogToAppForm(config: InteractiveDialogConfig): AppForm {
    const convertedFields = config.dialog.elements?.map((element, index) => ({
        ...convertDialogElementToAppField(element),
        position: index,
    })) || [];

    // Flatten first so a refresh field nested in a section still sets form.source
    // (matches webapp; otherwise refreshOnSelect errors with "`source` is not defined").
    const hasRefreshFields = flattenDialogElements(config.dialog.elements || []).some((element) => element.refresh === true);
    const sourceUrl = config.dialog.source_url;

    const form: AppForm = {
        title: config.dialog.title,
        header: config.dialog.introduction_text || undefined,
        fields: convertedFields,
        submit_buttons: config.dialog.submit_buttons || undefined,

        // Pass through submit label from dialog config
        submit_label: config.dialog.submit_label || undefined,

        // Set source if sourceUrl is provided or if any fields have refresh enabled (matching webapp behavior)
        source: ((sourceUrl && sourceUrl.trim()) || hasRefreshFields) ? {
            path: sourceUrl || '/dialog/refresh',
            expand: {},
        } : undefined,
        submit: {
            path: '/dialog/submit',
            expand: {},
        },
    };

    return form;
}
