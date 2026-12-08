// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {usePreventRemove} from '@react-navigation/native';
import {useNavigation} from 'expo-router';
import moment from 'moment-timezone';
import React, {useCallback, useEffect, useMemo, useReducer, useRef, useState} from 'react';
import {useIntl} from 'react-intl';
import {ActionSheetIOS, Alert, Keyboard, Platform, View} from 'react-native';
import {KeyboardAwareScrollView, type KeyboardAwareScrollViewRef} from 'react-native-keyboard-controller';
import {SafeAreaView} from 'react-native-safe-area-context';

import {handleGotoLocation} from '@actions/remote/command';
import Button from '@components/button';
import Markdown from '@components/markdown';
import NavigationButton from '@components/navigation_button';
import {Screens} from '@constants';
import {AppCallResponseTypes, AppFieldTypes, DEFAULT_TIME_INTERVAL_MINUTES} from '@constants/apps';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import useDidUpdate from '@hooks/did_update';
import {getModalHeaderOptions} from '@hooks/navigation_header';
import {navigateBack} from '@screens/navigation';
import {filterEmptyOptions} from '@utils/apps';
import {resolveRelativeDate, parseDateInTimezone} from '@utils/date_utils';
import {mapAppFieldTypeToDialogType, getDataSourceForAppFieldType, flattenAppFields, mergeUserValues} from '@utils/dialog_utils';
import {checkDialogElementForError, checkIfErrorsMatchElements} from '@utils/integrations';
import {logDebug, logWarning} from '@utils/log';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {secureGetFromRecord} from '@utils/types';
import {typography} from '@utils/typography';

import AppsFormField from './apps_form_field';
import AppsFormGrid from './apps_form_grid';
import AppsFormRowDetail from './apps_form_row_detail';
import CollapsibleSection from './collapsible_section';
import DialogIntroductionText from './dialog_introduction_text';
import useGridRow from './use_grid_row';

const getStyleFromTheme = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        container: {
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.03),
            height: '100%',
        },
        errorContainer: {
            marginTop: 15,
            marginLeft: 15,
        },
        scrollView: {
            paddingBottom: 20,
            marginTop: 10,
        },
        errorLabel: {
            textAlign: 'left',
            color: theme.errorTextColor,
            ...typography('Body', 75, 'Regular'),
        },
        buttonContainer: {
            paddingTop: 20,
            paddingLeft: 50,
            paddingRight: 50,
        },
        buttonsWrapper: {
            marginHorizontal: 5,
        },
    };
});

function fieldsAsElements(fields?: AppField[]): DialogElement[] {
    return fields?.filter((f) => Boolean(f.name)).map((f) => {
        return {
            name: f.name || '',
            display_name: f.label || '',
            type: mapAppFieldTypeToDialogType(f.type || 'text'),
            subtype: f.subtype,
            default: f.value || '',
            placeholder: f.hint || '',
            help_text: f.description || '',
            optional: !f.is_required,
            min_length: f.min_length || 0,
            max_length: f.max_length || 0,
            data_source: getDataSourceForAppFieldType(f.type || 'text'),
            options: f.options?.map((option) => ({
                text: option.label || '',
                value: option.value || '',
            })),
            multiselect: f.multiselect,

            // checkbox_matrix validation in checkDialogElementForError is guarded on
            // matrix_config, so omitting it here made that whole block unreachable:
            // malformed row:col entries were submitted verbatim instead of showing
            // "Invalid matrix selection format".
            matrix_config: f.matrix_config && {
                rows: f.matrix_config.rows.map((row) => ({
                    text: row.label || '',
                    value: row.value || '',
                })),
                columns: f.matrix_config.columns.map((column) => ({
                    text: column.label || '',
                    value: column.value || '',
                })),
                row_selection: f.matrix_config.row_selection,
            },
        } as DialogElement;
    }) || [];
}

const close = () => {
    Keyboard.dismiss();
    navigateBack();
};

export type Props = {
    form: AppForm;
    refreshOnSelect: (field: AppField, values: AppFormValues, value: AppFormValue) => Promise<DoAppCallResult<FormResponseData>>;
    submit: (values: AppFormValues) => Promise<DoAppCallResult<FormResponseData>>;
    performLookupCall: (field: AppField, values: AppFormValues, value: AppFormValue) => Promise<DoAppCallResult<AppLookupResponse>>;

    // When refreshNonce changes, the form is re-fetched with refreshForm and the values
    // the user entered are kept.
    refreshForm?: (values: AppFormValues) => Promise<DoAppCallResult<FormResponseData>>;
    refreshNonce?: number;
    channelId?: string;
}

type Errors = {[name: string]: string}
const emptyErrorsState: Errors = {};

// Returns true if this field or any of its (recursively nested) children have an error.
function sectionHasError(field: AppField, errors: Errors): boolean {
    if (field.type !== AppFieldTypes.COLLAPSIBLE) {
        return Boolean(field.name && errors[field.name]);
    }
    return (field.collapsible_config?.fields || []).some((child) => sectionHasError(child, errors));
}

// A section's key for expand tracking and React keys: its name, or a tree path
// when unnamed. renderField must derive the path the same way (same unfiltered arrays).
function sectionKeyFor(field: AppField, path: string): string {
    return field.name || path;
}

function containsGrid(fields?: AppField[]): boolean {
    return Boolean(fields?.some((f) => f.type === AppFieldTypes.COLLAPSIBLE &&
        (f.collapsible_config?.layout === 'grid' || containsGrid(f.collapsible_config?.fields))));
}

function childPath(parentPath: string, index: number): string {
    return parentPath === '' ? `${index}` : `${parentPath}/${index}`;
}

// Partial version map: errored sections only, each bumped by 1 from `prev`.
function computeExpandBumps(
    fields: AppField[],
    errors: Errors,
    prev: Record<string, number>,
    parentPath = '',
): Record<string, number> {
    const next: Record<string, number> = {};
    fields.forEach((f, index) => {
        if (f.type !== AppFieldTypes.COLLAPSIBLE) {
            return;
        }

        // Bump this section if its subtree holds an error, then always recurse: a
        // section may itself be error-free while a nested section still needs to open.
        const path = childPath(parentPath, index);
        if (sectionHasError(f, errors)) {
            const key = sectionKeyFor(f, path);
            next[key] = (prev[key] || 0) + 1;
        }
        Object.assign(next, computeExpandBumps(f.collapsible_config?.fields || [], errors, prev, path));
    });
    return next;
}

type ValuesAction = {name: string; value: AppFormValue} | {elements?: AppField[]} | {values: AppFormValues}
function valuesReducer(state: AppFormValues, action: ValuesAction) {
    if ('values' in action) {
        return action.values;
    }

    if (!('name' in action)) {
        // Merge server values over user input so a refresh keeps what they typed.
        return {...state, ...initValues(action.elements)};
    }

    if (state[action.name] === action.value) {
        return state;
    }
    return {...state, [action.name]: action.value};
}

export function initValues(fields?: AppField[]) {
    const values: AppFormValues = {};
    fields?.forEach((field) => {
        if (field.type === AppFieldTypes.COLLAPSIBLE) {
            Object.assign(values, initValues(field.collapsible_config?.fields));
            return;
        }

        if (!field.name) {
            return;
        }

        if (field.type === AppFieldTypes.BOOL) {
            // For boolean fields, use explicit value or default to false
            values[field.name] = field.value === true || String(field.value).toLowerCase() === 'true';
        } else if (field.type === AppFieldTypes.DATETIME && field.is_required && !field.value) {
            // Auto-populate required datetime fields with current time (matching webapp)
            // Use field's location_timezone if set, so the default aligns with the displayed timezone
            const fieldTimezone = field.datetime_config?.location_timezone;
            const currentTime = fieldTimezone ? moment.tz(fieldTimezone) : moment();
            const timeInterval = field.datetime_config?.time_interval || field.time_interval || DEFAULT_TIME_INTERVAL_MINUTES;

            // Round up to next time interval
            const minutesMod = currentTime.minutes() % timeInterval;
            const defaultMoment = minutesMod === 0? currentTime.clone().seconds(0).milliseconds(0): currentTime.clone().add(timeInterval - minutesMod, 'minutes').seconds(0).milliseconds(0);

            // Clamp to min/max bounds
            if (field.min_date) {
                const resolved = resolveRelativeDate(field.min_date, fieldTimezone);
                const minMoment = parseDateInTimezone(resolved, fieldTimezone);
                if (!minMoment) {
                    logWarning('[initValues] Could not parse min_date for field', field.name, resolved);
                } else if (defaultMoment.isBefore(minMoment)) {
                    defaultMoment.set({year: minMoment.year(), month: minMoment.month(), date: minMoment.date(), hour: minMoment.hour(), minute: minMoment.minute(), second: 0});
                }
            }
            if (field.max_date) {
                const resolved = resolveRelativeDate(field.max_date, fieldTimezone);
                const maxMoment = parseDateInTimezone(resolved, fieldTimezone);
                if (!maxMoment) {
                    logWarning('[initValues] Could not parse max_date for field', field.name, resolved);
                } else if (defaultMoment.isAfter(maxMoment)) {
                    defaultMoment.set({year: maxMoment.year(), month: maxMoment.month(), date: maxMoment.date(), hour: maxMoment.hour(), minute: maxMoment.minute(), second: 0});
                }
            }

            values[field.name] = defaultMoment.toISOString();
        } else if (field.type === AppFieldTypes.CHECKBOX_GROUP || field.type === AppFieldTypes.CHECKBOX_MATRIX) {
            // Always an array: native Apps forms may omit the value or send ''.
            values[field.name] = Array.isArray(field.value) ? field.value : [];
        } else if (field.value !== undefined && field.value !== null) {
            // Use provided value for non-boolean fields
            values[field.name] = field.value;
        } else {
            // Initialize empty fields with empty string
            values[field.name] = '';
        }
    });
    return values;
}

function AppsFormComponent({
    form,
    refreshOnSelect,
    submit,
    performLookupCall,
    refreshForm,
    refreshNonce,
    channelId = '',
}: Props) {
    const scrollView = useRef<KeyboardAwareScrollViewRef>(null);
    const isMountedRef = useRef(true);

    // Synchronous in-flight guard: `submitting` state lags a render, so a double-tap
    // would submit twice. The ref blocks the second call before any await.
    const submittingRef = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const [uploadingFields, setUploadingFieldsState] = useState<Set<string>>(new Set());
    const intl = useIntl();
    const serverUrl = useServerUrl();
    const [error, setError] = useState('');
    const [errors, setErrors] = useState(emptyErrorsState);
    const [values, dispatchValues] = useReducer(valuesReducer, form.fields, initValues);

    // Owns which grid row (if any) is open on its own screen, and whether the
    // viewport is wide enough to edit a grid's cells in place instead.
    const {openRow, setOpenRowName, closeRow, rowTitle} = useGridRow(form.fields, form.submit_buttons, values);

    // Tracks per-section expand triggers. Incrementing a key forces the named
    // CollapsibleSection to open even if the user previously collapsed it.
    const [expandVersions, setExpandVersions] = useState<Record<string, number>>({});
    const theme = useTheme();
    const style = getStyleFromTheme(theme);
    const navigation = useNavigation();

    const setFieldUploading = useCallback((fieldName: string, uploading: boolean) => {
        setUploadingFieldsState((prev) => {
            const has = prev.has(fieldName);
            if (uploading === has) {
                return prev;
            }
            const next = new Set(prev);
            if (uploading) {
                next.add(fieldName);
            } else {
                next.delete(fieldName);
            }
            return next;
        });
    }, []);

    // Latest value the user entered for each field, re-applied when the form is refreshed
    // on return so user input survives (including edits made while the refresh was in
    // flight) while untouched fields pick up new server values.
    const userValuesRef = useRef<AppFormValues>({});
    const [edited, setEdited] = useState(false);

    // Set while a field refresh is pending. The form it returns carries the
    // user's unsubmitted edits, so they stay protected by the discard prompt.
    const fieldRefreshPendingRef = useRef(false);

    // The fields as they were when a refresh on return started; set while one is pending.
    const refreshPreviousFieldsRef = useRef<Map<string, AppField> | undefined>(undefined);
    const refreshSeqRef = useRef(0);

    // A submit or field refresh replaces the form with one that owns its values; drop
    // any pending refresh on return so its user values aren't applied to that form.
    const cancelRefreshOnReturn = useCallback(() => {
        refreshSeqRef.current++;
        refreshPreviousFieldsRef.current = undefined;
    }, []);

    useDidUpdate(() => {
        const fromFieldRefresh = fieldRefreshPendingRef.current;
        fieldRefreshPendingRef.current = false;

        const previousFields = refreshPreviousFieldsRef.current;
        if (previousFields) {
            refreshPreviousFieldsRef.current = undefined;
            const refreshedFields = flattenAppFields(form.fields || []);

            // Forget values for removed fields so a later refresh can't restore them.
            const refreshedNames = new Set(refreshedFields.map((f) => f.name));
            for (const name of Object.keys(userValuesRef.current)) {
                if (!refreshedNames.has(name)) {
                    delete userValuesRef.current[name];
                }
            }

            dispatchValues({values: mergeUserValues(refreshedFields, initValues(form.fields), previousFields, userValuesRef.current)});
            return;
        }

        userValuesRef.current = {};
        if (!fromFieldRefresh) {
            setEdited(false);
        }
        dispatchValues({elements: form.fields});
    }, [form]);

    const submitButtons = useMemo(() => {
        return flattenAppFields(form.fields || []).find((f) => f.name === form.submit_buttons);
    }, [form]);

    const updateErrors = useCallback((elements: DialogElement[], fieldErrors?: {[x: string]: string}, formError?: string): boolean => {
        let hasErrors = false;
        let hasHeaderError = false;
        if (formError) {
            hasErrors = true;
            hasHeaderError = true;
            setError(formError);
        } else {
            setError('');
        }

        if (fieldErrors && Object.keys(fieldErrors).length > 0) {
            hasErrors = true;
            if (checkIfErrorsMatchElements(fieldErrors, elements)) {
                setErrors(fieldErrors);
            } else if (!hasHeaderError) {
                hasHeaderError = true;

                // Don't expose field names or error details to prevent form structure enumeration
                setError(intl.formatMessage({
                    id: 'apps.error.responses.unknown_field_error',
                    defaultMessage: 'An error occurred with a form field. Please contact the app developer.',
                }));
            }
        }

        if (hasErrors) {
            if (hasHeaderError && scrollView.current) {
                scrollView.current.scrollTo({x: 0, y: 0});
            }
        }
        return hasErrors;
    }, [intl]);

    // Open every errored section (at any depth) so the user can find the problem.
    const bumpErroredSections = useCallback((fieldErrors: Errors) => {
        setExpandVersions((prev) => ({...prev, ...computeExpandBumps(form.fields || [], fieldErrors, prev)}));
    }, [form.fields]);

    const onChange = useCallback((name: string, value: AppFormValue) => {
        const field = flattenAppFields(form.fields || []).find((f) => f.name === name);
        if (!field) {
            logDebug('AppsFormComponent: Field not found for onChange', {name});
            return;
        }

        const newValues = {...values, [name]: value};
        userValuesRef.current[name] = value;
        if (values[name] !== value) {
            setEdited(true);
        }

        if (field.refresh) {
            cancelRefreshOnReturn();
            fieldRefreshPendingRef.current = true;
            refreshOnSelect(field, newValues, value).then((res) => {
                // Check if component is still mounted before updating state
                if (!isMountedRef.current) {
                    return;
                }

                // Only a form response replaces the form; clear the flag otherwise.
                if (res.error || res.data?.type !== AppCallResponseTypes.FORM) {
                    fieldRefreshPendingRef.current = false;
                }

                if (res.error) {
                    const errorResponse = res.error;
                    const errorMsg = errorResponse.text;
                    const newErrors = errorResponse.data?.errors;

                    // Flatten to leaf fields so a nested-field server error matches its element.
                    const elements = fieldsAsElements(flattenAppFields(form.fields || []));
                    updateErrors(elements, newErrors, errorMsg);

                    // Open any section holding a refreshed-field error (as submit does).
                    if (newErrors) {
                        bumpErroredSections(newErrors);
                    }
                    return;
                }

                const callResponse = res.data!;
                switch (callResponse.type) {
                    case AppCallResponseTypes.FORM:
                        return;
                    case AppCallResponseTypes.OK:
                    case AppCallResponseTypes.NAVIGATE:
                        updateErrors([], undefined, intl.formatMessage({
                            id: 'apps.error.responses.unexpected_type',
                            defaultMessage: 'App response type was not expected. Response type: {type}',
                        }, {
                            type: callResponse.type,
                        }));
                        return;
                    default:
                        updateErrors([], undefined, intl.formatMessage({
                            id: 'apps.error.responses.unknown_type',
                            defaultMessage: 'App response type not supported. Response type: {type}.',
                        }, {
                            type: callResponse.type,
                        }));
                }
            }).catch((err) => {
                fieldRefreshPendingRef.current = false;

                // Handle promise rejection gracefully
                if (isMountedRef.current) {
                    logWarning('RefreshOnSelect failed:', err);
                }
            });
        }

        dispatchValues({name, value});
    }, [form, values, refreshOnSelect, updateErrors, bumpErroredSections, intl, cancelRefreshOnReturn]);

    // Memoize elements conversion for performance; flatten collapsible containers to leaf fields
    const elements = useMemo(() => fieldsAsElements(flattenAppFields(form.fields || [])), [form.fields]);

    const handleSubmit = useCallback(async (button?: string) => {
        if (submittingRef.current || uploadingFields.size > 0) {
            return;
        }

        const fieldErrors: {[name: string]: string} = {};
        let hasErrors = false;
        elements?.forEach((element) => {
            const newError = checkDialogElementForError(
                element,
                element.name === form.submit_buttons ? button : secureGetFromRecord(values, element.name),
                intl,
            );
            if (newError) {
                hasErrors = true;
                fieldErrors[element.name] = newError;
            }
        });

        if (hasErrors) {
            setErrors(fieldErrors);
            bumpErroredSections(fieldErrors);
            return;
        }

        const submission = {...values};

        if (button && form.submit_buttons) {
            submission[form.submit_buttons] = button;
        }

        submittingRef.current = true;
        setSubmitting(true);
        cancelRefreshOnReturn();
        fieldRefreshPendingRef.current = false;

        const res = await submit(submission);

        // Check if component is still mounted before updating state
        if (!isMountedRef.current) {
            return;
        }

        if (res.error) {
            const errorResponse = res.error;
            const errorMessage = errorResponse.text;
            hasErrors = updateErrors(elements, errorResponse.data?.errors, errorMessage);
            if (!hasErrors) {
                close();
                return;
            }
            if (errorResponse.data?.errors) {
                bumpErroredSections(errorResponse.data.errors);
            }
            submittingRef.current = false;
            setSubmitting(false);
            return;
        }

        setError('');
        setErrors(emptyErrorsState);
        setExpandVersions({});

        const callResponse = res.data!;
        switch (callResponse.type) {
            case AppCallResponseTypes.OK:
                close();
                return;
            case AppCallResponseTypes.NAVIGATE:
                close();
                handleGotoLocation(serverUrl, intl, callResponse.navigate_to_url!);
                return;
            case AppCallResponseTypes.FORM:
                submittingRef.current = false;
                setSubmitting(false);
                return;
            default:
                updateErrors([], undefined, intl.formatMessage({
                    id: 'apps.error.responses.unknown_type',
                    defaultMessage: 'App response type not supported. Response type: {type}.',
                }, {
                    type: callResponse.type,
                }));
                submittingRef.current = false;
                setSubmitting(false);
        }
    }, [elements, form, values, submit, uploadingFields, updateErrors, bumpErroredSections, serverUrl, intl, cancelRefreshOnReturn]);

    const refreshOnReturn = useCallback(async () => {
        if (!refreshForm) {
            return;
        }

        const seq = ++refreshSeqRef.current;
        refreshPreviousFieldsRef.current = new Map(flattenAppFields(form.fields || []).flatMap((f) => (f.name ? [[f.name, f] as const] : [])));

        let res: DoAppCallResult<FormResponseData>;
        try {
            res = await refreshForm(values);
        } catch (err) {
            res = {error: {type: AppCallResponseTypes.ERROR, text: err instanceof Error ? err.message : String(err)}};
        }

        if (!isMountedRef.current || seq !== refreshSeqRef.current) {
            return;
        }

        // A returned form arrives through the form prop, which applies the user values.
        if (res.data?.type !== AppCallResponseTypes.FORM) {
            refreshPreviousFieldsRef.current = undefined;
        }

        if (res.error) {
            updateErrors(elements, res.error.data?.errors, res.error.text);
        }
    }, [refreshForm, form.fields, values, elements, updateErrors]);

    useDidUpdate(() => {
        if (refreshNonce) {
            refreshOnReturn();
        }
    }, [refreshNonce]);

    // Default submit lives in the header (like edit_profile) so it clears the keyboard;
    // forms with their own submit_buttons keep those inline instead.
    const hasSubmitButtonsField = Boolean(submitButtons?.options?.length);
    const submitLabel = form.submit_label || intl.formatMessage({id: 'interactive_dialog.submit', defaultMessage: 'Submit'});
    const rowDoneLabel = intl.formatMessage({id: 'interactive_dialog.grid.row_done', defaultMessage: 'Done'});
    useEffect(() => {
        // Inside a grid row the header check means "done with this row" and
        // returns to the table. Submitting from here would send the whole
        // form while one record is on screen.
        if (openRow) {
            navigation.setOptions({
                headerRight: () => (
                    <View testID='apps_form_row_detail.done'>
                        <NavigationButton
                            onPress={closeRow}
                            iconName='check'
                            iconSize={24}
                            accessibilityLabel={rowDoneLabel}
                        />
                    </View>
                ),
            });
            return;
        }
        if (hasSubmitButtonsField) {
            navigation.setOptions({headerRight: undefined});
            return;
        }
        navigation.setOptions({
            headerRight: () => (

                // The View testID constrains the Detox hit area to the button, not the title
                // (see edit_profile.save.button). NavigationButton matches the header convention.
                <View testID='interactive_dialog.submit.button'>
                    <NavigationButton
                        onPress={() => handleSubmit()}
                        disabled={submitting || uploadingFields.size > 0}
                        iconName='check'
                        iconSize={24}
                        accessibilityLabel={submitLabel}
                    />
                </View>
            ),
        });
    }, [navigation, hasSubmitButtonsField, submitting, uploadingFields, submitLabel, handleSubmit, openRow, closeRow, rowDoneLabel]);

    // A table can hold many rows of edits, and a swipe down, the close button
    // or Android back would drop them all. Ask first. A submit closes the
    // dialog while submitting, so it is never asked about.
    const hasGrid = useMemo(() => containsGrid(form.fields), [form.fields]);
    usePreventRemove(hasGrid && edited && !submitting, ({data}) => {
        Keyboard.dismiss();
        const message = intl.formatMessage({id: 'interactive_dialog.discard.message', defaultMessage: 'Your edits have not been submitted and will be lost.'});
        const keep = intl.formatMessage({id: 'interactive_dialog.discard.keep', defaultMessage: 'Keep editing'});
        const discard = intl.formatMessage({id: 'interactive_dialog.discard.confirm', defaultMessage: 'Discard changes'});
        const leave = () => navigation.dispatch(data.action);

        // Each platform's own confirmation: an action sheet on iOS, a dialog
        // on Android.
        if (Platform.OS === 'ios') {
            ActionSheetIOS.showActionSheetWithOptions(
                {message, options: [discard, keep], destructiveButtonIndex: 0, cancelButtonIndex: 1},
                (index) => index === 0 && leave(),
            );
            return;
        }
        Alert.alert(
            intl.formatMessage({id: 'interactive_dialog.discard.title', defaultMessage: 'Discard changes?'}),
            message,
            [
                {text: keep, style: 'cancel'},
                {text: discard, style: 'destructive', onPress: leave},
            ],
        );
    });

    // Inside a row the corner close would discard the whole table, so it goes
    // back to the table instead, as any screen pushed inside a modal does, and
    // the header names the row. Leaving the row restores the form's title; an
    // undefined headerTitle would fall back to the route name.
    const backToTableLabel = intl.formatMessage({id: 'interactive_dialog.grid.back_to_table_label', defaultMessage: 'Back to table'});
    const openRowTitle = openRow ? rowTitle(openRow) : '';
    const formTitle = form.title || '';
    useDidUpdate(() => {
        navigation.setOptions({
            headerTitle: openRow ? openRowTitle : formTitle,
            headerLeft: openRow ? () => (
                <View testID='apps_form_row_detail.back'>
                    <NavigationButton
                        onPress={closeRow}
                        iconName='chevron-left'
                        iconSize={24}
                        accessibilityLabel={backToTableLabel}
                    />
                </View>
            ) : getModalHeaderOptions(theme, close, 'close.apps_form.button').headerLeft,
        });
    }, [Boolean(openRow), openRowTitle, formTitle]);

    const performLookup = useCallback(async (name: string, userInput: string): Promise<AppSelectOption[]> => {
        const field = flattenAppFields(form.fields || []).find((f) => f.name === name);
        if (!field?.name) {
            return [];
        }

        const res = await performLookupCall(field, values, userInput);

        // Check if component is still mounted before updating state
        if (!isMountedRef.current) {
            return [];
        }

        if (res.error) {
            const errorResponse = res.error;
            const errMsg = errorResponse.text || intl.formatMessage({
                id: 'apps.error.unknown',
                defaultMessage: 'Unknown error occurred.',
            });
            setErrors({[field.name]: errMsg});
            return [];
        }

        const callResp = res.data!;
        switch (callResp.type) {
            case AppCallResponseTypes.OK: {
                let items = callResp.data?.items || [];
                items = items.filter(filterEmptyOptions);
                return items;
            }
            case AppCallResponseTypes.FORM:
            case AppCallResponseTypes.NAVIGATE: {
                const errMsg = intl.formatMessage({
                    id: 'apps.error.responses.unexpected_type',
                    defaultMessage: 'App response type was not expected. Response type: {type}',
                }, {
                    type: callResp.type,
                },
                );
                setErrors({[field.name]: errMsg});
                return [];
            }
            default: {
                const errMsg = intl.formatMessage({
                    id: 'apps.error.responses.unknown_type',
                    defaultMessage: 'App response type not supported. Response type: {type}.',
                }, {
                    type: callResp.type,
                },
                );
                setErrors({[field.name]: errMsg});
                return [];
            }
        }
    }, [form, values, performLookupCall, intl]);

    // Cleanup on unmount to prevent memory leaks
    useEffect(() => {
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    // A grid cell is an input stripped of its label, help text and error: the
    // column header carries the name and the grid draws the error itself. See
    // AppsFormGrid's renderCell.
    const renderGridCell = useCallback((field: AppField, onFocusChange?: (name: string, focused: boolean) => void): React.ReactNode => {
        if (!field.name) {
            return null;
        }

        // An action_button's label IS its button text, so keep the field intact
        // — stripping it would leave a blank, untappable-looking cell. A markdown
        // field's description IS its displayed content, so keep that too;
        // clearing it would render an empty cell. Every other field type takes
        // its label from the column header, so label/help text are stripped.
        const cellField: AppField = (() => {
            if (field.type === AppFieldTypes.ACTION_BUTTON) {
                return field;
            }
            const keepDescription = field.type === AppFieldTypes.MARKDOWN;
            return {...field, label: '', modal_label: '', description: keepDescription ? field.description : ''};
        })();
        const value = secureGetFromRecord(values, field.name);

        // The visible label is stripped (the column header carries it), so name
        // the input itself for screen readers.
        const cellAccessibilityLabel = field.modal_label || field.label || field.name;
        return (
            <AppsFormField
                field={cellField}
                key={field.name}
                name={field.name}
                accessibilityLabel={cellAccessibilityLabel}
                compact={true}
                onFocusChange={onFocusChange}
                errorText={undefined}
                value={value || ''}
                performLookup={performLookup}
                onChange={onChange}
                setFieldUploading={setFieldUploading}
                channelId={channelId}
                serverUrl={serverUrl}
            />
        );
    }, [values, performLookup, onChange, setFieldUploading, channelId, serverUrl]);

    // `path` indexes the unfiltered field tree (same as computeExpandBumps) so
    // force-expand keys line up; filtered-out children just render as null.
    const renderField = useCallback((field: AppField, path: string, depth = 0, inSheet = false): React.ReactNode => {
        if (field.type === AppFieldTypes.COLLAPSIBLE) {
            // A grid container lays its child sections out as an editable table:
            // cells edit in place, and a row can be opened into its own single-
            // row view. See AppsFormGrid and useGridRow.
            if (field.collapsible_config?.layout === 'grid') {
                return (
                    <AppsFormGrid
                        key={sectionKeyFor(field, path)}
                        field={field}
                        gridPath={path}
                        values={values}
                        errors={errors}
                        excludeName={form.submit_buttons}
                        renderCell={renderGridCell}
                        renderField={(f, cellInSheet) => renderField(f, f.name || '', 0, cellInSheet)}
                        onOpenRow={setOpenRowName}
                    />
                );
            }

            const rawChildren = field.collapsible_config?.fields || [];
            const renderedChildren = rawChildren.map((child, i) => renderField(child, childPath(path, i), depth + 1));

            // Drop a section with no visible fields (e.g. only submit_buttons).
            if (!renderedChildren.some(Boolean)) {
                return null;
            }
            const key = sectionKeyFor(field, path);
            return (
                <CollapsibleSection
                    key={key}
                    label={field.label || field.name || ''}
                    initiallyExpanded={field.collapsible_config?.expanded ?? true}
                    bordered={field.collapsible_config?.bordered ?? true}
                    depth={depth}
                    hasError={sectionHasError(field, errors)}
                    forceExpandVersion={expandVersions[key]}
                    testID={`AppFormSection.${key}`}
                >
                    {renderedChildren}
                </CollapsibleSection>
            );
        }
        if (!field.name || field.name === form.submit_buttons) {
            return null;
        }
        const value = secureGetFromRecord(values, field.name);
        const fieldValue = field.type === AppFieldTypes.BOOL ? (value ?? false) : (value || '');
        return (
            <AppsFormField
                field={field}
                key={field.name}
                name={field.name}
                inSheet={inSheet}
                errorText={secureGetFromRecord(errors, field.name)}
                value={fieldValue}
                performLookup={performLookup}
                onChange={onChange}
                setFieldUploading={setFieldUploading}
                channelId={channelId}
                serverUrl={serverUrl}
            />
        );
    }, [values, errors, expandVersions, performLookup, onChange, setFieldUploading, channelId, serverUrl, form.submit_buttons, renderGridCell, setOpenRowName]);

    // A grid row's cells render through the normal field path with full label,
    // help text and error. An unnamed section among them is keyed by its
    // position in the row so two of them don't collide.
    const renderRowDetailField = useCallback(
        (field: AppField, index: number): React.ReactNode => renderField(field, field.name || `row_detail/${index}`),
        [renderField],
    );

    return (
        <SafeAreaView
            testID='interactive_dialog.screen'
            style={style.container}
        >
            <KeyboardAwareScrollView
                ref={scrollView}
                keyboardDismissMode='interactive'
                keyboardShouldPersistTaps='handled'
                contentContainerStyle={style.scrollView}
                mode='layout'
                testID='interactive_dialog.scroll_view'
            >
                {error && (
                    <View style={style.errorContainer} >
                        <Markdown
                            baseTextStyle={style.errorLabel}
                            location={Screens.APPS_FORM}
                            disableAtMentions={true}
                            value={error}
                            theme={theme}
                        />
                    </View>
                )}
                {!openRow && form.header &&
                    <DialogIntroductionText
                        value={form.header}
                    />
                }
                {openRow ? (
                    <AppsFormRowDetail
                        row={openRow}
                        excludeName={form.submit_buttons}
                        renderField={renderRowDetailField}
                    />
                ) : (form.fields || []).map((field, index) => renderField(field, childPath('', index)))}
                {!openRow && hasSubmitButtonsField && (
                    <View
                        style={style.buttonsWrapper}
                    >
                        {submitButtons?.options?.map((o) => (
                            <View
                                key={o.value}
                                style={style.buttonContainer}
                            >
                                <Button
                                    onPress={() => handleSubmit(o.value)}
                                    theme={theme}
                                    size='lg'
                                    text={o.label || ''}
                                    disabled={submitting || uploadingFields.size > 0}
                                    testID={`interactive_dialog.submit_button.${o.value}`}
                                />
                            </View>
                        ))}
                    </View>
                )}
            </KeyboardAwareScrollView>
        </SafeAreaView>
    );
}

export default AppsFormComponent;
