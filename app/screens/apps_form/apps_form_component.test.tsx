// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DatabaseProvider} from '@nozbe/watermelondb/react';
import {usePreventRemove} from '@react-navigation/native';
import {act, fireEvent, within} from '@testing-library/react-native';
import React from 'react';
import {ActionSheetIOS, Alert, Platform, StyleSheet, View} from 'react-native';

import {executeDialogAction} from '@actions/remote/integrations';
import {AppFieldTypes} from '@constants/apps';
import Preferences from '@constants/preferences';
import {SNACK_BAR_TYPE} from '@constants/snack_bar';
import {ThemeContext} from '@context/theme';
import DatabaseManager from '@database/manager';
import {bottomSheet, dismissBottomSheet} from '@screens/navigation';
import {renderWithEverything, renderWithIntl} from '@test/intl-test-helper';
import {showSnackBar} from '@utils/snack_bar';
import {changeOpacity} from '@utils/theme';

import AppsFormComponent, {initValues} from './apps_form_component';

import type {Database} from '@nozbe/watermelondb';

// The default submit action is registered in the modal header via
// navigation.setOptions({headerRight: ...}) rather than rendered inline. The
// global expo-router mock in test/setup.ts returns a no-op setOptions, so we
// override it here to capture the registered headerRight for assertions.
const mockSetOptions = jest.fn();
const mockDispatch = jest.fn();
jest.mock('expo-router', () => ({
    router: {
        push: jest.fn(),
        replace: jest.fn(),
        back: jest.fn(),
        canGoBack: jest.fn(() => true),
        canDismiss: jest.fn(() => true),
        dismiss: jest.fn(),
        dismissAll: jest.fn(),
        dismissTo: jest.fn(),
        setParams: jest.fn(),
        navigate: jest.fn(),
    },
    useRouter: () => ({
        push: jest.fn(),
        replace: jest.fn(),
        back: jest.fn(),
        canGoBack: jest.fn(() => true),
        navigate: jest.fn(),
    }),
    useNavigation: () => ({
        navigate: jest.fn(),
        goBack: jest.fn(),
        canGoBack: jest.fn(() => true),
        setOptions: mockSetOptions,
        dispatch: mockDispatch,
        setParams: jest.fn(),
        getState: jest.fn(() => ({})),
        addListener: jest.fn(() => jest.fn()),
    }),
    useSegments: () => [],
    usePathname: () => '/',
    useLocalSearchParams: () => ({}),
    useGlobalSearchParams: () => ({}),
    Link: 'Link',
    Redirect: 'Redirect',
    Stack: {Screen: 'Screen'},
    Tabs: {Screen: 'Screen'},
}));

// Returns the most recently registered headerRight render function (or undefined
// if the component cleared it, which it does for forms with submit_buttons).
const getHeaderSubmit = () => {
    for (let i = mockSetOptions.mock.calls.length - 1; i >= 0; i--) {
        const o = mockSetOptions.mock.calls[i][0];
        if (o && 'headerRight' in o) {
            return o.headerRight;
        }
    }
    return undefined;
};

const getLastHeaderOption = (key: string) => mockSetOptions.mock.calls.findLast(([o]) => o && key in o)?.[0][key];

// The submit testID sits on a wrapper View (to constrain the Detox hit area), so
// the actual onPress lives on its Pressable child. fireEvent.press does not
// descend into children, so press the Pressable directly.
const pressSubmit = (wrapper: any) => {
    fireEvent.press(wrapper.children[0]);
};

jest.mock('@screens/navigation', () => ({
    navigateBack: jest.fn(),
    bottomSheet: jest.fn(),
    dismissBottomSheet: jest.fn(() => Promise.resolve()),
}));

jest.mock('@actions/remote/integrations', () => ({
    executeDialogAction: jest.fn(() => Promise.resolve({data: {}})),
}));

jest.mock('@utils/snack_bar', () => ({
    showSnackBar: jest.fn(),
}));

jest.mock('@actions/remote/command', () => ({
    handleGotoLocation: jest.fn(),
}));

type MockFieldProps = {name: string; value: AppFormValue; onChange: (name: string, value: AppFormValue) => void; field: AppField; accessibilityLabel?: string; compact?: boolean; inSheet?: boolean; onFocusChange?: (name: string, focused: boolean) => void};

// Latest props each field rendered with, keyed by field name.
const mockFieldProps: Record<string, MockFieldProps> = {};
jest.mock('./apps_form_field', () => {
    const MockField = (props: {name: string}) => {
        mockFieldProps[props.name] = props as MockFieldProps;
        return null;
    };
    return {
        __esModule: true,
        default: MockField,
    };
});

const serverUrl = 'http://localhost:8065';

function getProps(form: Partial<AppForm> = {}) {
    return {
        form: {
            title: 'Test',
            fields: [],
            ...form,
        } as AppForm,
        submit: jest.fn().mockResolvedValue({data: {type: 'ok'}}),
        performLookupCall: jest.fn(),
        refreshOnSelect: jest.fn(),
    };
}

describe('AppsFormComponent submit button', () => {
    let database: Database;

    beforeEach(async () => {
        jest.clearAllMocks();
        mockSetOptions.mockClear();
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('registers a header Submit button when the form has no submit_buttons field', () => {
        renderWithEverything(<AppsFormComponent {...getProps()}/>, {database, serverUrl});

        const headerRight = getHeaderSubmit();
        expect(headerRight).toEqual(expect.any(Function));

        const {getByTestId} = renderWithEverything(<>{headerRight?.()}</>, {database, serverUrl});
        expect(getByTestId('interactive_dialog.submit.button')).toBeTruthy();
    });

    it('renders inline Submit buttons from submit_buttons field when options exist', () => {
        const form: Partial<AppForm> = {
            submit_buttons: 'action',
            fields: [{
                name: 'action',
                type: 'static_select',
                options: [
                    {label: 'Approve', value: 'approve'},
                    {label: 'Reject', value: 'reject'},
                ],
            }] as AppField[],
        };

        renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        // Default header Submit button should not appear — inline option buttons replace it.
        expect(getHeaderSubmit()).toBeUndefined();
    });

    it('registers a header Submit when submit_buttons field has no options', () => {
        const form: Partial<AppForm> = {
            submit_buttons: 'action',
            fields: [{
                name: 'action',
                type: 'static_select',
                options: [],
            }] as AppField[],
        };

        renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        const headerRight = getHeaderSubmit();
        expect(headerRight).toEqual(expect.any(Function));

        const {getByTestId} = renderWithEverything(<>{headerRight?.()}</>, {database, serverUrl});
        expect(getByTestId('interactive_dialog.submit.button')).toBeTruthy();
    });

    it('honors form.submit_label as the submit button accessibility label', () => {
        renderWithEverything(
            <AppsFormComponent {...getProps({submit_label: 'Triage'})}/>,
            {database, serverUrl},
        );

        const headerRight = getHeaderSubmit();
        expect(headerRight).toEqual(expect.any(Function));

        // The header submit is now a checkmark icon button, so the label is exposed
        // to assistive tech via accessibilityLabel rather than visible text.
        const {getByLabelText} = renderWithEverything(<>{headerRight?.()}</>, {database, serverUrl});
        expect(getByLabelText('Triage')).toBeTruthy();
    });

    describe('checkbox_matrix validation on submit', () => {
        // Goes through fieldsAsElements() so a dropped matrix_config would skip validation.
        const matrixForm = (value: string[]): Partial<AppForm> => ({
            fields: [{
                name: 'permissions',
                type: 'checkbox_matrix',
                is_required: false,
                value,
                matrix_config: {
                    rows: [{label: 'Posts', value: 'posts'}],
                    columns: [{label: 'View', value: 'view'}],
                    row_selection: 'multiple',
                },
            }] as AppField[],
        });

        const submitViaHeader = async () => {
            const headerRight = getHeaderSubmit();
            expect(headerRight).toEqual(expect.any(Function));
            const {getByTestId} = renderWithEverything(<>{headerRight?.()}</>, {database, serverUrl});
            await act(async () => {
                pressSubmit(getByTestId('interactive_dialog.submit.button'));
            });
        };

        it('should block submit when a matrix entry references an unknown row', async () => {
            const props = getProps(matrixForm(['nope:view']));
            renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            await submitViaHeader();

            expect(props.submit).not.toHaveBeenCalled();
        });

        // Control: proves the block above is caused by the malformed value and not by
        // submission being broken in this harness for some unrelated reason.
        it('should allow submit when the matrix entry is valid', async () => {
            const props = getProps(matrixForm(['posts:view']));
            renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            await submitViaHeader();

            expect(props.submit).toHaveBeenCalled();
        });
    });
});

describe('initValues', () => {
    it('initializes top-level field values', () => {
        const fields: AppField[] = [
            {name: 'name', type: 'text', value: 'Alice'} as AppField,
            {name: 'agree', type: 'bool', value: true} as AppField,
        ];

        expect(initValues(fields)).toEqual({name: 'Alice', agree: true});
    });

    it('should initialize empty-string checkbox values as empty arrays', () => {
        const fields: AppField[] = [
            {name: 'tags', type: 'checkbox_group', value: ''} as AppField,
            {name: 'permissions', type: 'checkbox_matrix', value: ''} as AppField,
        ];

        expect(initValues(fields)).toEqual({tags: [], permissions: []});
    });
});

describe('AppsFormComponent collapsible field data flow', () => {
    let database: Database;

    beforeEach(async () => {
        jest.clearAllMocks();
        mockSetOptions.mockClear();
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('blocks a second submit while the first is still in flight', async () => {
        // A rapid double-tap on the header button must not submit twice. The in-flight
        // ref guard rejects the second press synchronously, before the first resolves.
        let resolveSubmit: (value: DoAppCallResult<FormResponseData>) => void = () => {};
        const submitMock = jest.fn(() => new Promise<DoAppCallResult<FormResponseData>>((resolve) => {
            resolveSubmit = resolve;
        }));
        const form: Partial<AppForm> = {
            fields: [{name: 'name', type: 'text', value: 'Alice'} as AppField],
        };
        const props = {...getProps(form), submit: submitMock};

        renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

        const headerRight = getHeaderSubmit();
        expect(headerRight).toEqual(expect.any(Function));
        const {getByTestId} = renderWithEverything(<>{headerRight?.()}</>, {database, serverUrl});

        await act(async () => {
            const button = getByTestId('interactive_dialog.submit.button');
            pressSubmit(button);
            pressSubmit(button);
            await new Promise((r) => setImmediate(r));
        });

        expect(submitMock).toHaveBeenCalledTimes(1);

        await act(async () => {
            resolveSubmit({data: {type: 'ok'}});
            await new Promise((r) => setImmediate(r));
        });
    });
});

describe('AppsFormComponent grid layout', () => {
    let database: Database;

    // A grid container whose two child collapsibles are rows, each with an
    // order and a weight cell.
    const gridForm: Partial<AppForm> = {
        fields: [{
            name: 'orders',
            type: 'collapsible',
            label: 'Orders',
            collapsible_config: {
                layout: 'grid',
                expanded: true,
                bordered: true,
                fields: [
                    {name: 'row1',
                        type: 'collapsible',
                        label: 'Row 1',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            {name: 'cell_weight', type: 'text', label: 'Weight'},
                        ]}} as AppField,
                    {name: 'row2',
                        type: 'collapsible',
                        label: 'Row 2',
                        collapsible_config: {fields: [
                            {name: 'cell_order2', type: 'text', label: 'Order'},
                            {name: 'cell_weight2', type: 'text', label: 'Weight'},
                        ]}} as AppField,
                ],
            },
        } as AppField],
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        mockSetOptions.mockClear();
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
        jest.restoreAllMocks();
    });

    it('renders a grid-layout collapsible as a table with column headers, not a stacked section', () => {
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(gridForm)}/>, {database, serverUrl});

        expect(getByTestId('apps_form_grid.orders')).toBeTruthy();
        expect(getByTestId('apps_form_grid.header.cell_order')).toBeTruthy();
        expect(getByTestId('apps_form_grid.header.cell_weight')).toBeTruthy();

        // A grid is not drawn as a normal stacked collapsible.
        expect(queryByTestId('AppFormSection.orders')).toBeNull();
    });

    it('edits a tall field (radio) from its cell in a sheet over the table', () => {
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);

        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{
                        name: 'row1',
                        type: 'collapsible',
                        label: 'Row 1',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            {name: 'cell_status',
                                type: 'radio',
                                label: 'Status',
                                value: 'shipped',
                                options: [
                                    {label: 'New', value: 'new'},
                                    {label: 'Shipped', value: 'shipped'},
                                ]},
                        ]},
                    } as AppField],
                },
            } as AppField],
        };

        const {getByTestId, queryByTestId, getByText} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        // The radio's cell shows its value; the control is not in the row.
        expect(mockFieldProps.cell_order).toBeTruthy();
        expect(mockFieldProps.cell_status).toBeUndefined();
        expect(within(getByTestId('apps_form_grid.cell.cell_status')).queryByText('Shipped')).toBeTruthy();

        act(() => {
            fireEvent.press(getByTestId('apps_form_grid.cell.cell_status.edit'));
        });

        // The sheet's header names the field and the row, so the radio renders
        // in its sheet form, without its own label. Done closes it.
        expect(getByTestId('apps_form_cell_editor')).toBeTruthy();
        expect(getByText('Edit Status')).toBeTruthy();
        expect(within(getByTestId('apps_form_cell_editor')).getByText('Row 1')).toBeTruthy();
        expect(mockFieldProps.cell_status.inSheet).toBe(true);

        act(() => {
            fireEvent.press(getByTestId('apps_form_cell_editor.done'));
        });
        expect(queryByTestId('apps_form_cell_editor')).toBeNull();
    });

    it('should summarize a nested section cell from its fields', () => {
        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{
                        name: 'row1',
                        type: 'collapsible',
                        label: 'Row 1',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            {name: 'cell_more',
                                type: 'collapsible',
                                label: 'More',
                                collapsible_config: {fields: [
                                    {name: 'cell_carrier', type: 'text', label: 'Carrier', value: 'Courier'},
                                    {name: 'cell_signed', type: 'bool', label: 'Signed', value: true},
                                    {name: 'cell_insured', type: 'bool', label: 'Insured', value: false},
                                ]}},
                        ]},
                    } as AppField],
                },
            } as AppField],
        };

        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        expect(within(getByTestId('apps_form_grid.cell.cell_more')).queryByText('Courier, Signed')).toBeTruthy();
    });

    it('should give the open cell sheet a refreshed field definition, and close it if the field is removed', () => {
        const form = (options: AppSelectOption[] | undefined): Partial<AppForm> => ({
            fields: [{
                name: 'orders',
                type: 'collapsible',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{
                        name: 'row1',
                        type: 'collapsible',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            ...(options ? [{name: 'cell_status', type: 'radio', label: 'Status', options} as AppField] : []),
                        ]},
                    } as AppField],
                },
            } as AppField],
        });
        const props = getProps(form([{label: 'New', value: 'new'}]));
        const {getByTestId, queryByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

        act(() => {
            fireEvent.press(getByTestId('apps_form_grid.cell.cell_status.edit'));
        });

        const refreshed = [{label: 'New', value: 'new'}, {label: 'Held', value: 'held'}];
        rerender(
            <AppsFormComponent
                {...props}
                form={{...props.form, ...form(refreshed)}}
            />,
        );
        expect(mockFieldProps.cell_status.field.options).toEqual(refreshed);

        rerender(
            <AppsFormComponent
                {...props}
                form={{...props.form, ...form(undefined)}}
            />,
        );
        expect(queryByTestId('apps_form_cell_editor')).toBeNull();
    });

    it('makes a cell of every field type editable', () => {
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);

        // One cell per AppField type. A missing key fails when a type is added.
        const byType: Record<AppFieldType, AppField> = {
            text: {name: 't_text', type: 'text', subtype: 'password'},
            static_select: {name: 't_static', type: 'static_select'},
            dynamic_select: {name: 't_dynamic', type: 'dynamic_select'},
            bool: {name: 't_bool', type: 'bool'},
            user: {name: 't_user', type: 'user'},
            channel: {name: 't_channel', type: 'channel'},
            markdown: {name: 't_markdown', type: 'markdown', description: 'note'},
            radio: {name: 't_radio', type: 'radio'},
            file: {name: 't_file', type: 'file'},
            date: {name: 't_date', type: 'date'},
            datetime: {name: 't_datetime', type: 'datetime'},
            checkbox_group: {name: 't_checks', type: 'checkbox_group'},
            checkbox_matrix: {name: 't_matrix', type: 'checkbox_matrix'},
            action_button: {name: 't_action', type: 'action_button', label: 'Go'},
            collapsible: {name: 't_nested', type: 'collapsible', collapsible_config: {fields: []}},
        };
        expect(Object.keys(byType).sort()).toEqual([...Object.values(AppFieldTypes)].sort());

        const cells = [...Object.values(byType), {name: 't_textarea', type: 'text', subtype: 'textarea'} as AppField];
        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{name: 'row1', type: 'collapsible', label: 'Row 1', collapsible_config: {fields: cells}} as AppField],
                },
            } as AppField],
        };

        const {queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        // Each cell is either its control in place or a button that opens it.
        cells.forEach(({name = ''}) => {
            expect(Boolean(mockFieldProps[name]) || Boolean(queryByTestId(`apps_form_grid.cell.${name}.edit`))).toBe(true);
        });
        expect(queryByTestId('apps_form_grid.cell.t_textarea.edit')).toBeTruthy();
        expect(mockFieldProps.t_text).toBeTruthy();
    });

    describe('action buttons', () => {
        const action = (name: string, label: string) => ({name, type: 'action_button', label, action_button_url: `/${name}`} as AppField);
        const row = (name: string, actions: AppField[]) => ({
            name,
            type: 'collapsible',
            label: name,
            collapsible_config: {fields: [{name: `${name}_order`, type: 'text', label: 'Order'}, ...actions]},
        } as AppField);
        const actionsForm = (rows: AppField[]): Partial<AppForm> => ({
            fields: [{name: 'orders', type: 'collapsible', label: 'Orders', collapsible_config: {layout: 'grid', fields: rows}} as AppField],
        });

        beforeEach(() => {
            Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);
        });

        it('puts every row\'s actions behind a menu when any row has several, and runs the one chosen', async () => {
            const form = actionsForm([
                row('row1', [action('r1_details', 'Details'), action('r1_track', 'Track')]),
                row('row2', [action('r2_details', 'Details')]),
            ]);
            const {getByTestId, getByText} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

            expect(getByText('Actions')).toBeTruthy();
            expect(mockFieldProps.r1_details).toBeUndefined();
            expect(mockFieldProps.r2_details).toBeUndefined();
            expect(getByTestId('apps_form_grid.row.row2.actions')).toBeTruthy();

            fireEvent.press(getByTestId('apps_form_grid.row.row1.actions'));
            expect(bottomSheet).toHaveBeenCalledTimes(1);

            const renderContent = jest.mocked(bottomSheet).mock.calls[0][0];
            const menu = renderWithEverything(<>{renderContent()}</>, {database, serverUrl});
            expect(menu.getByText('Details')).toBeTruthy();
            jest.mocked(executeDialogAction).mockResolvedValueOnce({error: new Error('failed')});
            await act(async () => {
                fireEvent.press(menu.getByText('Track'));
            });

            expect(dismissBottomSheet).toHaveBeenCalled();
            expect(executeDialogAction).toHaveBeenCalledWith(serverUrl, '/r1_track', undefined);
            expect(showSnackBar).toHaveBeenCalledWith({barType: SNACK_BAR_TYPE.DIALOG_ACTION_ERROR});
        });

        it('should not run a readonly action from the menu', async () => {
            const form = actionsForm([
                row('row1', [action('r1_details', 'Details'), {...action('r1_track', 'Track'), readonly: true}]),
            ]);
            const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

            fireEvent.press(getByTestId('apps_form_grid.row.row1.actions'));
            const renderContent = jest.mocked(bottomSheet).mock.calls[0][0];
            const menu = renderWithEverything(<>{renderContent()}</>, {database, serverUrl});
            await act(async () => {
                fireEvent.press(menu.getByText('Track'));
            });

            expect(executeDialogAction).not.toHaveBeenCalled();
            expect(dismissBottomSheet).not.toHaveBeenCalled();
        });

        it('shows the action itself when every row has just one', () => {
            const form = actionsForm([
                row('row1', [action('r1_details', 'Details')]),
                row('row2', [action('r2_details', 'Details')]),
            ]);
            const {queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

            expect(mockFieldProps.r1_details).toBeTruthy();
            expect(mockFieldProps.r2_details).toBeTruthy();
            expect(queryByTestId('apps_form_grid.row.row1.actions')).toBeNull();
        });

        it('lists an opened row\'s actions in their own section, apart from its fields', async () => {
            const form = actionsForm([
                row('row1', [action('r1_details', 'Details'), action('r1_track', 'Track')]),
            ]);
            const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

            act(() => {
                fireEvent.press(getByTestId('apps_form_grid.row.row1.open'));
            });

            expect(mockFieldProps.row1_order).toBeTruthy();
            expect(mockFieldProps.r1_details).toBeUndefined();
            const section = getByTestId('apps_form_row_actions');
            expect(within(section).getByText('Details')).toBeTruthy();

            jest.mocked(executeDialogAction).mockResolvedValueOnce({error: new Error('failed')});
            await act(async () => {
                fireEvent.press(within(section).getByText('Track'));
            });
            expect(executeDialogAction).toHaveBeenCalledWith(serverUrl, '/r1_track', undefined);
            expect(showSnackBar).toHaveBeenCalledWith({barType: SNACK_BAR_TYPE.DIALOG_ACTION_ERROR});
        });
    });

    it('counts files in a file cell rather than showing their ids', () => {
        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{
                        name: 'row1',
                        type: 'collapsible',
                        label: 'Row 1',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            {name: 'cell_label', type: 'file', label: 'Label', value: 'id1,id2'},
                        ]},
                    } as AppField],
                },
            } as AppField],
        };

        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        expect(within(getByTestId('apps_form_grid.cell.cell_label')).queryByText('2 files')).toBeTruthy();
    });

    it('edits cells inline and exposes an expand control to open the row', () => {
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);

        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(gridForm)}/>, {database, serverUrl});

        // Cells are live inputs, so each leaf field renders an AppsFormField.
        expect(mockFieldProps.cell_order).toBeTruthy();
        expect(mockFieldProps.cell_weight).toBeTruthy();

        // The cell's rules bound the input, which draws no box of its own. The
        // last row leaves its rule to the table's border.
        const orderCell = getByTestId('apps_form_grid.cell.cell_order');
        const boxed = orderCell.findAllByType(View).
            map((node) => StyleSheet.flatten(node.props.style)).
            filter((style) => style?.borderWidth === 1);
        expect(boxed).toHaveLength(0);
        expect(StyleSheet.flatten(orderCell.props.style).borderBottomWidth).toBe(1);
        expect(StyleSheet.flatten(getByTestId('apps_form_grid.cell.cell_order2').props.style).borderBottomWidth).toBeUndefined();

        // Each row also has its own expand control to open the single-row view.
        expect(getByTestId('apps_form_grid.row.row1.open')).toBeTruthy();
    });

    it('strips a cell field label but names the input, and keeps an action_button label', () => {
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);

        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{
                        name: 'row1',
                        type: 'collapsible',
                        label: 'Row 1',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            {name: 'cell_action', type: 'action_button', label: 'Details', action_button_url: '/x'},
                        ]},
                    } as AppField],
                },
            } as AppField],
        };

        renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        // A normal cell's visible label is stripped (the column header carries
        // it), but the input is still named for screen readers and rendered
        // compactly.
        expect(mockFieldProps.cell_order.field.label).toBe('');
        expect(mockFieldProps.cell_order.accessibilityLabel).toBe('Order');
        expect(mockFieldProps.cell_order.compact).toBe(true);

        // An action_button's label IS its button text, so it is kept.
        expect(mockFieldProps.cell_action.field.label).toBe('Details');
    });

    it('falls back to rendering fields when a grid has no row cells to lay out', () => {
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);

        // A grid container whose only child is a leaf (no row collapsibles) has
        // no columns; it must render that field rather than crash on the header.
        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    fields: [
                        {name: 'stray', type: 'text', label: 'Stray'} as AppField,
                    ],
                },
            } as AppField],
        };

        const {queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        // No table is drawn, but the stray field still renders.
        expect(queryByTestId('apps_form_grid.orders')).toBeNull();
        expect(mockFieldProps.stray).toBeTruthy();
    });

    it('opens a row titled in the header, with back in place of close, which returns to the table', () => {
        const submitMock = jest.fn().mockResolvedValue({data: {type: 'ok'}});
        const props = {...getProps(gridForm), submit: submitMock};
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();

        act(() => {
            fireEvent.press(getByTestId('apps_form_grid.row.row1.open'));
        });

        expect(getByTestId('apps_form_row_detail.row1')).toBeTruthy();
        expect(getLastHeaderOption('headerTitle')).toBe('Row 1');

        const header = renderWithEverything(<>{getLastHeaderOption('headerLeft')?.()}</>, {database, serverUrl});
        act(() => {
            fireEvent.press(header.getByLabelText('Back to table'));
        });

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();
        expect(getByTestId('apps_form_grid.orders')).toBeTruthy();
        expect(getLastHeaderOption('headerTitle')).toBe('Test');
        expect(submitMock).not.toHaveBeenCalled();
    });

    it('keeps edits made in a row when the header Done returns to the table, without submitting', () => {
        const submitMock = jest.fn().mockResolvedValue({data: {type: 'ok'}});
        const props = {...getProps(gridForm), submit: submitMock};
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

        act(() => {
            fireEvent.press(getByTestId('apps_form_grid.row.row1.open'));
        });
        act(() => {
            mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
        });

        const header = renderWithEverything(<>{getHeaderSubmit()?.()}</>, {database, serverUrl});
        expect(header.queryByTestId('interactive_dialog.submit.button')).toBeNull();
        act(() => {
            fireEvent.press(header.getByLabelText('Done'));
        });

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();
        expect(mockFieldProps.cell_order.value).toBe('SO-9');
        expect(submitMock).not.toHaveBeenCalled();
    });

    describe('closing a table with unsubmitted edits', () => {
        const action = {type: 'GO_BACK'};
        const prevented = () => jest.mocked(usePreventRemove).mock.calls.at(-1);
        const editAndLeave = () => {
            renderWithEverything(<AppsFormComponent {...getProps(gridForm)}/>, {database, serverUrl});
            expect(prevented()?.[0]).toBe(false);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            expect(prevented()?.[0]).toBe(true);
            act(() => {
                prevented()?.[1]({data: {action}} as Parameters<Parameters<typeof usePreventRemove>[1]>[0]);
            });
        };

        afterEach(() => {
            Platform.OS = 'ios';
        });

        it('asks in an iOS action sheet, and closes only on Discard', () => {
            const sheetSpy = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => undefined);
            editAndLeave();

            expect(sheetSpy).toHaveBeenCalledTimes(1);
            const [options, onSelect] = sheetSpy.mock.calls[0];
            onSelect(options.cancelButtonIndex ?? -1);
            expect(mockDispatch).not.toHaveBeenCalled();

            onSelect(Number(options.destructiveButtonIndex));
            expect(mockDispatch).toHaveBeenCalledWith(action);
        });

        it('asks in an Android dialog, and closes only on Discard', () => {
            Platform.OS = 'android';
            const alertSpy = jest.spyOn(Alert, 'alert');
            editAndLeave();

            expect(alertSpy).toHaveBeenCalledTimes(1);
            const buttons = alertSpy.mock.calls[0][2];
            buttons?.find((b) => b.style === 'cancel')?.onPress?.();
            expect(mockDispatch).not.toHaveBeenCalled();

            buttons?.find((b) => b.style === 'destructive')?.onPress?.();
            expect(mockDispatch).toHaveBeenCalledWith(action);
        });

        it('should keep asking after a field refresh replaces the form', async () => {
            const refreshForm: Partial<AppForm> = {
                fields: [{
                    name: 'orders',
                    type: 'collapsible',
                    collapsible_config: {
                        layout: 'grid',
                        fields: [{
                            name: 'row1',
                            type: 'collapsible',
                            collapsible_config: {fields: [{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]},
                        } as AppField],
                    },
                } as AppField],
            };
            const props = {...getProps(refreshForm), refreshOnSelect: jest.fn().mockResolvedValue({data: {type: 'form'}})};
            const {rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            await act(async () => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            expect(props.refreshOnSelect).toHaveBeenCalledTimes(1);

            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            expect(prevented()?.[0]).toBe(true);
        });

        it('should stop asking when the form is replaced by anything but a field refresh', () => {
            const props = getProps(gridForm);
            const {rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            expect(prevented()?.[0]).toBe(true);

            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            expect(prevented()?.[0]).toBe(false);
        });
    });

    it('should show the fields of an unnamed section in the row view', () => {
        const form: Partial<AppForm> = {
            fields: [{
                name: 'orders',
                type: 'collapsible',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{
                        name: 'row1',
                        type: 'collapsible',
                        collapsible_config: {fields: [
                            {name: 'cell_order', type: 'text', label: 'Order'},
                            {type: 'collapsible',
                                label: 'Address',
                                collapsible_config: {fields: [
                                    {name: 'street', type: 'text', label: 'Street', is_required: true},
                                ]}} as AppField,
                        ]},
                    } as AppField],
                },
            } as AppField],
        };
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});
        expect(mockFieldProps.street).toBeUndefined();

        act(() => {
            fireEvent.press(getByTestId('apps_form_grid.row.row1.open'));
        });

        expect(mockFieldProps.street).toBeTruthy();
    });

    it('keeps a nameless row in a nameless grid reachable by its tree path', () => {
        // Both the grid and its single row collapsible have no name. The row must
        // still render and open so its cells are not silently dropped.
        const namelessForm: Partial<AppForm> = {
            fields: [{
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
                    expanded: true,
                    bordered: true,
                    fields: [
                        {
                            type: 'collapsible',
                            label: 'Row',
                            collapsible_config: {fields: [
                                {name: 'cell_order', type: 'text', label: 'Order'},
                            ]},
                        } as AppField,
                    ],
                },
            } as AppField],
        };

        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(namelessForm)}/>, {database, serverUrl});

        // Grid at form path '0', row at index 0 -> namespaced path '::pos::0/0'.
        act(() => {
            fireEvent.press(getByTestId('apps_form_grid.row.::pos::0/0.open'));
        });

        // The row opened on its own screen, titled by its label.
        expect(getByTestId('apps_form_row_detail.undefined')).toBeTruthy();
        expect(getLastHeaderOption('headerTitle')).toBe('Row');
    });

    // The five core themes the PR checklist requires us to verify against.
    const CORE_THEME_KEYS = Object.keys(Preferences.THEMES) as Array<keyof typeof Preferences.THEMES>;

    const themeForm: Partial<AppForm> = {
        fields: [{
            name: 'orders',
            type: 'collapsible',
            label: 'Orders',
            collapsible_config: {
                layout: 'grid',
                fields: [{
                    name: 'row1',
                    type: 'collapsible',
                    label: 'Row 1',
                    collapsible_config: {fields: [
                        {name: 'cell_order', type: 'text', label: 'Order'},
                        {name: 'cell_status',
                            type: 'radio',
                            label: 'Status',
                            value: 'shipped',
                            options: [{label: 'Shipped', value: 'shipped'}]},
                    ]},
                } as AppField],
            },
        } as AppField],
    };

    // renderWithEverything pins the default theme, so drive each theme through context.
    const renderGridInTheme = (theme: Theme) => renderWithIntl(
        <DatabaseProvider database={database}>
            <ThemeContext.Provider value={theme}>
                <AppsFormComponent {...getProps(themeForm)}/>
            </ThemeContext.Provider>
        </DatabaseProvider>,
    );

    it('exercises the five core themes', () => {
        expect(CORE_THEME_KEYS).toEqual(['denim', 'sapphire', 'quartz', 'indigo', 'onyx']);
    });

    it.each(CORE_THEME_KEYS)('paints the grid from the %s theme', (key) => {
        const theme = Preferences.THEMES[key];
        const {getByText, getByTestId} = renderGridInTheme(theme);

        expect(StyleSheet.flatten(getByText('Order').props.style).color).toBe(changeOpacity(theme.centerChannelColor, 0.75));

        const orderCell = getByTestId('apps_form_grid.cell.cell_order');
        expect(StyleSheet.flatten(orderCell.props.style).backgroundColor).toBe(theme.centerChannelBg);

        // The cell being typed in is highlighted, and drops it on blur.
        act(() => {
            mockFieldProps.cell_order.onFocusChange?.('cell_order', true);
        });
        expect(StyleSheet.flatten(getByTestId('apps_form_grid.cell.cell_order').props.style).backgroundColor).toBe(changeOpacity(theme.buttonBg, 0.08));
        act(() => {
            mockFieldProps.cell_order.onFocusChange?.('cell_order', false);
        });
        expect(StyleSheet.flatten(getByTestId('apps_form_grid.cell.cell_order').props.style).backgroundColor).toBe(theme.centerChannelBg);

        expect(StyleSheet.flatten(getByText('Shipped').props.style).color).toBe(theme.centerChannelColor);

        const expandIcon = getByTestId('apps_form_grid.row.row1.open').findAll(
            (node) => StyleSheet.flatten(node.props.style)?.color === theme.buttonBg,
        );
        expect(expandIcon.length).toBeGreaterThan(0);
    });
});

describe('AppsFormComponent refresh on return', () => {
    let database: Database;

    const fields = (tasks: string, pickOptions: string[]) => [
        {name: 'notes', type: 'text', value: ''},
        {name: 'tasks', type: 'text', value: tasks},
        {name: 'pick', type: 'static_select', options: pickOptions.map((value) => ({label: value, value}))},
    ] as AppField[];

    const formBefore = {title: 'Cargo', fields: fields('1 task', ['a', 'b'])} as AppForm;
    const formAfter = {title: 'Cargo', fields: fields('2 tasks', ['a'])} as AppForm;

    beforeEach(async () => {
        jest.clearAllMocks();
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should refresh with the current values and keep what the user entered', async () => {
        const props = {...getProps(), refreshForm: jest.fn().mockResolvedValue({data: {type: 'form'}})};
        const {rerender} = renderWithEverything(
            <AppsFormComponent
                {...props}
                form={formBefore}
                refreshNonce={0}
            />,
            {database, serverUrl},
        );

        act(() => {
            mockFieldProps.notes.onChange('notes', 'my notes');
            mockFieldProps.pick.onChange('pick', {label: 'b', value: 'b'});
        });

        await act(async () => {
            rerender(
                <AppsFormComponent
                    {...props}
                    form={formBefore}
                    refreshNonce={1}
                />,
            );
        });

        expect(props.refreshForm).toHaveBeenCalledWith(expect.objectContaining({notes: 'my notes', tasks: '1 task'}));

        rerender(
            <AppsFormComponent
                {...props}
                form={formAfter}
                refreshNonce={1}
            />,
        );

        expect(mockFieldProps.notes.value).toBe('my notes');
        expect(mockFieldProps.tasks.value).toBe('2 tasks');

        // The picked option was removed by the refresh.
        expect(mockFieldProps.pick.value).toBe('');
    });

    it('should not re-apply user values when the form is replaced without a refresh on return', () => {
        const props = getProps();
        const {rerender} = renderWithEverything(
            <AppsFormComponent
                {...props}
                form={formBefore}
            />,
            {database, serverUrl},
        );

        act(() => {
            mockFieldProps.notes.onChange('notes', 'my notes');
        });

        rerender(
            <AppsFormComponent
                {...props}
                form={formAfter}
            />,
        );

        expect(mockFieldProps.notes.value).toBe('');
    });

    it('should not restore a value when a removed field returns in a later refresh', async () => {
        const props = {...getProps(), refreshForm: jest.fn().mockResolvedValue({data: {type: 'form'}})};
        const formWithoutNotes = {title: 'Cargo', fields: formBefore.fields.filter((f) => f.name !== 'notes')} as AppForm;
        const {rerender} = renderWithEverything(
            <AppsFormComponent
                {...props}
                form={formBefore}
                refreshNonce={0}
            />,
            {database, serverUrl},
        );

        act(() => {
            mockFieldProps.notes.onChange('notes', 'my notes');
        });

        // # The first refresh removes the field
        await act(async () => {
            rerender(
                <AppsFormComponent
                    {...props}
                    form={formBefore}
                    refreshNonce={1}
                />,
            );
        });
        rerender(
            <AppsFormComponent
                {...props}
                form={formWithoutNotes}
                refreshNonce={1}
            />,
        );

        // # The second refresh brings it back
        await act(async () => {
            rerender(
                <AppsFormComponent
                    {...props}
                    form={formWithoutNotes}
                    refreshNonce={2}
                />,
            );
        });
        rerender(
            <AppsFormComponent
                {...props}
                form={formBefore}
                refreshNonce={2}
            />,
        );

        expect(mockFieldProps.notes.value).toBe('');
    });
});
