// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {DatabaseProvider} from '@nozbe/watermelondb/react';
import {usePreventRemove} from '@react-navigation/native';
import {act, fireEvent, within} from '@testing-library/react-native';
import React from 'react';
import {ActionSheetIOS, Alert, Platform, StyleSheet} from 'react-native';

import {executeDialogAction} from '@actions/remote/integrations';
import {AppFieldTypes} from '@constants/apps';
import Preferences from '@constants/preferences';
import {SNACK_BAR_TYPE} from '@constants/snack_bar';
import {ThemeContext} from '@context/theme';
import DatabaseManager from '@database/manager';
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

const getLastHeaderOption = (key: string) => [...mockSetOptions.mock.calls].reverse().find(([o]: [Record<string, unknown> | undefined]) => o && key in o)?.[0][key];

// The submit testID sits on a wrapper View (to constrain the Detox hit area), so
// the actual onPress lives on its Pressable child. fireEvent.press does not
// descend into children, so press the Pressable directly.
const pressSubmit = (wrapper: any) => {
    fireEvent.press(wrapper.children[0]);
};

jest.mock('@screens/navigation', () => ({
    navigateBack: jest.fn(),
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

type MockFieldProps = {
    name: string;
    value: AppFormValue;
    onChange: (name: string, value: AppFormValue) => void;
    setFieldUploading: (fieldName: string, uploading: boolean) => void;
};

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
    // order and a weight field.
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

    const oneRowForm = (fields: AppField[], gridConfig: AppCollapsibleConfig = {}): Partial<AppForm> => ({
        fields: [{
            name: 'orders',
            type: 'collapsible',
            label: 'Orders',
            collapsible_config: {
                ...gridConfig,
                layout: 'grid',
                fields: [{name: 'row1', type: 'collapsible', label: 'Row 1', collapsible_config: {fields}} as AppField],
            },
        } as AppField],
    });

    const openRow = (getByTestId: ReturnType<typeof renderWithEverything>['getByTestId'], key = 'row1') => {
        act(() => {
            fireEvent.press(getByTestId(`apps_form_cards.row.${key}`));
        });
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        mockSetOptions.mockClear();
        Object.keys(mockFieldProps).forEach((k) => delete mockFieldProps[k]);
        await DatabaseManager.init([serverUrl]);
        database = DatabaseManager.getServerDatabaseAndOperator(serverUrl).database;
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
        jest.restoreAllMocks();
    });

    it('should lay a grid out as one card per row, with no fields to edit in place', () => {
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(gridForm)}/>, {database, serverUrl});

        expect(getByTestId('apps_form_cards.orders')).toBeTruthy();
        expect(getByTestId('apps_form_cards.row.row1')).toBeTruthy();
        expect(getByTestId('apps_form_cards.row.row2')).toBeTruthy();
        expect(mockFieldProps.cell_order).toBeUndefined();
        expect(queryByTestId('AppFormSection.orders')).toBeNull();
    });

    it('should summarize a row by its first field, first select, and the next two fields', () => {
        const form = oneRowForm([
            {name: 'details', type: 'action_button', label: 'Details', action_button_url: '/details'},
            {name: 'cell_order', type: 'text', label: 'Order', value: 'SO-1042'},
            {name: 'cell_qty', type: 'text', label: 'Qty', value: '12'},
            {name: 'cell_status', type: 'static_select', label: 'Status', value: {label: 'Shipped', value: 'shipped'}},
            {name: 'cell_priority', type: 'radio', label: 'Priority', value: 'high', options: [{label: 'High', value: 'high'}]},
            {name: 'cell_notes', type: 'text', label: 'Notes', value: 'Fragile'},
        ]);
        const {getByTestId, queryByText} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        const card = getByTestId('apps_form_cards.row.row1');
        expect(within(card).getByText('SO-1042')).toBeTruthy();
        expect(within(getByTestId('apps_form_cards.row.row1.badge')).getByText('Shipped')).toBeTruthy();
        expect(within(getByTestId('apps_form_cards.row.row1.cell_qty')).getByText('12')).toBeTruthy();
        expect(within(getByTestId('apps_form_cards.row.row1.cell_priority')).getByText('High')).toBeTruthy();
        expect(queryByText('Fragile')).toBeNull();
        expect(queryByText('Details')).toBeNull();
        expect(card.props.accessibilityLabel).toBe('Open SO-1042, Shipped, Qty: 12, Priority: High');
    });

    it('should say what is unset rather than leave a blank', () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order', value: 'SO-1042'},
            {name: 'cell_status', type: 'static_select', label: 'Status'},
            {name: 'cell_qty', type: 'text', label: 'Qty'},
        ]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        expect(within(getByTestId('apps_form_cards.row.row1.badge')).getByText('No status')).toBeTruthy();
        expect(within(getByTestId('apps_form_cards.row.row1.cell_qty')).getByText('Not set')).toBeTruthy();
    });

    it('should summarize file and nested section fields in words', () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order'},
            {name: 'cell_label', type: 'file', label: 'Label', value: 'id1,id2'},
            {name: 'cell_more',
                type: 'collapsible',
                label: 'More',
                collapsible_config: {fields: [
                    {name: 'cell_carrier', type: 'text', label: 'Carrier', value: 'Courier'},
                    {name: 'cell_signed', type: 'bool', label: 'Signed', value: true},
                    {name: 'cell_insured', type: 'bool', label: 'Insured', value: false},
                ]}},
        ]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        expect(within(getByTestId('apps_form_cards.row.row1.cell_label')).getByText('2 files')).toBeTruthy();
        expect(within(getByTestId('apps_form_cards.row.row1.cell_more')).getByText('Courier, Signed')).toBeTruthy();
    });

    it('should flag a card whose row has fields that failed validation, until they are edited', async () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order', value: 'SO-1042'},
            {name: 'cell_weight', type: 'text', label: 'Weight', is_required: true},
        ]);
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});
        expect(queryByTestId('apps_form_cards.row.row1.error')).toBeNull();

        // The header's View wraps a NavigationButton; press it without
        // rendering a second tree.
        const pressHeaderRight = () => getHeaderSubmit()?.().props.children.props.onPress();
        await act(async () => {
            pressHeaderRight();
        });

        expect(within(getByTestId('apps_form_cards.row.row1.error')).getByText('1 field needs attention')).toBeTruthy();
        expect(getByTestId('apps_form_cards.row.row1').props.accessibilityLabel).toBe('Open SO-1042, Weight: Not set, 1 field needs attention');

        openRow(getByTestId);
        act(() => {
            mockFieldProps.cell_weight.onChange('cell_weight', '5');
        });
        act(() => {
            pressHeaderRight();
        });

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();
        expect(queryByTestId('apps_form_cards.row.row1.error')).toBeNull();
    });

    it('should count errors inside an unnamed section of a row', async () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order', value: 'SO-1042'},
            {type: 'collapsible', label: 'Address', collapsible_config: {fields: [{name: 'street', type: 'text', label: 'Street', is_required: true}]}} as AppField,
        ]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        await act(async () => {
            getHeaderSubmit()?.().props.children.props.onPress();
        });

        expect(within(getByTestId('apps_form_cards.row.row1.error')).getByText('1 field needs attention')).toBeTruthy();
    });

    it('should render every field type in a card without editing any of them', () => {
        // One field per AppField type. A missing key fails when a type is added.
        const byType: Record<AppFieldType, AppField> = {
            text: {name: 't_text', type: 'text', subtype: 'password', value: 'secret'},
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

        const {getByTestId, queryByText} = renderWithEverything(<AppsFormComponent {...getProps(oneRowForm(Object.values(byType)))}/>, {database, serverUrl});

        expect(getByTestId('apps_form_cards.row.row1')).toBeTruthy();
        expect(queryByText('secret')).toBeNull();
        expect(Object.keys(mockFieldProps)).toHaveLength(0);
    });

    it('falls back to rendering fields when a grid has no rows to lay out', () => {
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

        expect(queryByTestId('apps_form_cards.orders')).toBeNull();
        expect(mockFieldProps.stray).toBeTruthy();
    });

    it('lists an opened row\'s actions in their own section, apart from its fields', async () => {
        const action = (name: string, label: string) => ({name, type: 'action_button', label, action_button_url: `/${name}`} as AppField);
        const form = oneRowForm([{name: 'row1_order', type: 'text', label: 'Order'}, {...action('r1_details', 'Details'), description: 'Opens the order'}, action('r1_track', 'Track')]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        openRow(getByTestId);

        expect(mockFieldProps.row1_order).toBeTruthy();
        expect(mockFieldProps.r1_details).toBeUndefined();
        const section = getByTestId('apps_form_row_actions');
        expect(getByTestId('apps_form_row_actions.heading')).toHaveTextContent('Actions');
        expect(within(section).getByText('Details')).toBeTruthy();
        expect(within(section).getByText('Opens the order')).toBeTruthy();

        jest.mocked(executeDialogAction).mockResolvedValueOnce({error: new Error('failed')});
        await act(async () => {
            fireEvent.press(within(section).getByText('Track'));
        });
        expect(executeDialogAction).toHaveBeenCalledWith(serverUrl, '/r1_track', undefined);
        expect(showSnackBar).toHaveBeenCalledWith({barType: SNACK_BAR_TYPE.DIALOG_ACTION_ERROR});
    });

    it('should head a row\'s actions with its grid\'s actions_label', () => {
        const form = oneRowForm(
            [{name: 'cell_order', type: 'text', label: 'Order'}, {name: 'r1_track', type: 'action_button', label: 'Track', action_button_url: '/track'}],
            {actions_label: 'Order actions'},
        );
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        openRow(getByTestId);

        expect(getByTestId('apps_form_row_actions.heading')).toHaveTextContent('Order actions');
    });

    it('should show an action\'s icon only when it is a known Compass glyph', () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order'},
            {name: 'r1_details', type: 'action_button', label: 'Details', action_button_url: '/details', action_button_icon: 'eye-outline'},
            {name: 'r1_track', type: 'action_button', label: 'Track', action_button_url: '/track', action_button_icon: 'not-a-glyph'},
        ]);
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        openRow(getByTestId);

        expect(getByTestId('apps_form_row_actions.r1_details.icon')).toBeTruthy();
        expect(getByTestId('apps_form_row_actions.r1_details')).toHaveProp('accessibilityLabel', 'Details');
        expect(queryByTestId('apps_form_row_actions.r1_track.icon')).toBeNull();
        expect(getByTestId('apps_form_row_actions.r1_track')).toHaveTextContent('Track');
    });

    it('should set danger actions apart in an error-tinted card below the others, and colour styled ones', () => {
        const theme = Preferences.THEMES.denim;
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order'},
            {name: 'r1_cancel', type: 'action_button', label: 'Cancel order', action_button_url: '/cancel', action_button_style: 'danger'},
            {name: 'r1_details', type: 'action_button', label: 'Details', action_button_url: '/details'},
            {name: 'r1_track', type: 'action_button', label: 'Track', action_button_url: '/track', action_button_style: 'success'},
        ]);
        const {getByTestId, getByText} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        openRow(getByTestId);

        const regular = getByTestId('apps_form_row_actions.default');
        const danger = getByTestId('apps_form_row_actions.danger');
        expect(within(regular).getByText('Details')).toBeTruthy();
        expect(within(regular).getByText('Track')).toBeTruthy();
        expect(within(regular).queryByText('Cancel order')).toBeNull();
        expect(within(danger).getByText('Cancel order')).toBeTruthy();

        const cards = within(getByTestId('apps_form_row_actions')).getAllByTestId(/^apps_form_row_actions\.(default|danger)$/);
        expect(cards.map((card) => card.props.testID)).toEqual(['apps_form_row_actions.default', 'apps_form_row_actions.danger']);

        const dangerStyle = StyleSheet.flatten(danger.props.style);
        expect(dangerStyle.backgroundColor).toBe(changeOpacity(theme.errorTextColor, 0.08));
        expect(dangerStyle.borderColor).toBe(changeOpacity(theme.errorTextColor, 0.16));
        expect(StyleSheet.flatten(getByText('Cancel order').props.style).color).toBe(theme.errorTextColor);
        expect(StyleSheet.flatten(getByText('Track').props.style).color).toBe(theme.onlineIndicator);
        expect(StyleSheet.flatten(getByText('Details').props.style).color).toBe(theme.buttonBg);
    });

    it('should colour a card\'s badge and summary values from their chosen options\' styles', () => {
        const theme = Preferences.THEMES.denim;
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order', value: 'SO-1042'},
            {name: 'cell_status', type: 'radio', label: 'Status', value: 'shipped', options: [{label: 'Shipped', value: 'shipped', style: 'success'}]},
            {name: 'cell_priority', type: 'static_select', label: 'Priority', value: {label: 'Urgent', value: 'urgent'}, options: [{label: 'Urgent', value: 'urgent', style: 'danger'}]},
            {name: 'cell_carrier', type: 'static_select', label: 'Carrier', value: 'ups', options: [{label: 'UPS', value: 'ups', style: 'primary'}]},
        ]);
        const {getByTestId, getByText} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        expect(StyleSheet.flatten(getByTestId('apps_form_cards.row.row1.badge').props.style).backgroundColor).toBe(changeOpacity(theme.onlineIndicator, 0.12));
        expect(StyleSheet.flatten(getByText('Shipped').props.style).color).toBe(theme.onlineIndicator);
        expect(StyleSheet.flatten(getByText('Urgent').props.style).color).toBe(theme.errorTextColor);
        expect(StyleSheet.flatten(getByText('UPS').props.style).color).toBe(theme.centerChannelColor);
        expect(getByTestId('apps_form_cards.row.row1').props.accessibilityLabel).toBe('Open SO-1042, Shipped, Priority: Urgent, Carrier: UPS');
    });

    it('should lay a row\'s fields out inset, while a form without a grid keeps the default layout', () => {
        const {getByTestId, unmount} = renderWithEverything(<AppsFormComponent {...getProps(gridForm)}/>, {database, serverUrl});
        openRow(getByTestId);
        expect(mockFieldProps.cell_order).toMatchObject({variant: 'inset'});
        unmount();

        renderWithEverything(<AppsFormComponent {...getProps({fields: [{name: 'plain', type: 'text', label: 'Plain'}]})}/>, {database, serverUrl});
        expect(mockFieldProps.plain).toMatchObject({variant: 'default'});
    });

    it('opens a row titled in the header, with back in place of close, which returns to the cards', () => {
        const submitMock = jest.fn().mockResolvedValue({data: {type: 'ok'}});
        const props = {...getProps(gridForm), submit: submitMock};
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();
        openRow(getByTestId);

        expect(getByTestId('apps_form_row_detail.row1')).toBeTruthy();
        expect(getLastHeaderOption('headerTitle')).toBe('Row 1');

        const header = renderWithEverything(<>{getLastHeaderOption('headerLeft')?.()}</>, {database, serverUrl});
        act(() => {
            fireEvent.press(header.getByLabelText('Back to list'));
        });

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();
        expect(getByTestId('apps_form_cards.orders')).toBeTruthy();
        expect(getLastHeaderOption('headerTitle')).toBe('Test');
        expect(submitMock).not.toHaveBeenCalled();
    });

    it('keeps edits made in a row when the header Done returns to the cards, without submitting', () => {
        const submitMock = jest.fn().mockResolvedValue({data: {type: 'ok'}});
        const props = {...getProps(gridForm), submit: submitMock};
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

        openRow(getByTestId);
        act(() => {
            mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
        });

        const header = renderWithEverything(<>{getHeaderSubmit()?.()}</>, {database, serverUrl});
        expect(header.queryByTestId('interactive_dialog.submit.button')).toBeNull();
        act(() => {
            fireEvent.press(header.getByLabelText('Done'));
        });

        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();
        expect(within(getByTestId('apps_form_cards.row.row1')).getByText('SO-9')).toBeTruthy();
        expect(submitMock).not.toHaveBeenCalled();
    });

    describe('closing a grid with unsubmitted edits', () => {
        const action = {type: 'GO_BACK'};
        const prevented = () => jest.mocked(usePreventRemove).mock.lastCall;
        const editAndLeave = () => {
            const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(gridForm)}/>, {database, serverUrl});
            expect(prevented()?.[0]).toBe(false);
            openRow(getByTestId);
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
            const refreshForm = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]);
            const props = {...getProps(refreshForm), refreshOnSelect: jest.fn().mockResolvedValue({data: {type: 'form'}})};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            openRow(getByTestId);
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

        it('should keep asking when an earlier field refresh fails after a later one started', async () => {
            const refreshForm = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]);
            let failFirst: (value: unknown) => void = () => undefined;
            const refreshOnSelect = jest.fn().
                mockReturnValueOnce(new Promise((resolve) => {
                    failFirst = resolve;
                })).
                mockResolvedValueOnce({data: {type: 'form'}});
            const props = {...getProps(refreshForm), refreshOnSelect};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            await act(async () => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-10');
            });
            await act(async () => {
                failFirst({error: {type: 'error', text: 'failed'}});
            });

            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            expect(prevented()?.[0]).toBe(true);
        });

        it('should keep asking when a refresh dropped by a failed submit fails after a later one started', async () => {
            const refreshForm = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]);
            let failFirst: (value: unknown) => void = () => undefined;
            const refreshOnSelect = jest.fn().
                mockReturnValueOnce(new Promise((resolve) => {
                    failFirst = resolve;
                })).
                mockResolvedValueOnce({data: {type: 'form'}});
            const submit = jest.fn().mockResolvedValue({error: {type: 'error', text: 'Try again'}});
            const props = {...getProps(refreshForm), refreshOnSelect, submit};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});
            const pressHeaderRight = () => getHeaderSubmit()?.().props.children.props.onPress();

            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            act(() => {
                pressHeaderRight();
            });
            await act(async () => {
                pressHeaderRight();
            });
            expect(submit).toHaveBeenCalledTimes(1);

            openRow(getByTestId);
            await act(async () => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-10');
            });
            await act(async () => {
                failFirst({error: {type: 'error', text: 'failed'}});
            });

            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            expect(prevented()?.[0]).toBe(true);
        });

        it('should keep asking when a refresh dropped by a failed submit returns a form after a later one started', async () => {
            const refreshForm = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]);
            const refreshOnSelect = jest.fn().mockReturnValue(new Promise(() => undefined));
            const submit = jest.fn().mockResolvedValue({error: {type: 'error', text: 'Try again'}});
            const props = {...getProps(refreshForm), refreshOnSelect, submit};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});
            const pressHeaderRight = () => getHeaderSubmit()?.().props.children.props.onPress();
            const replaceForm = () => rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );

            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            act(() => {
                pressHeaderRight();
            });
            await act(async () => {
                pressHeaderRight();
            });
            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-10');
            });

            // The first refresh's form, then the second's.
            replaceForm();
            replaceForm();
            expect(prevented()?.[0]).toBe(true);
        });

        it('should keep asking when a refresh returns a form during a submit that then fails', async () => {
            const refreshForm = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]);
            let failSubmit: (value: unknown) => void = () => undefined;
            const submit = jest.fn().mockReturnValue(new Promise((resolve) => {
                failSubmit = resolve;
            }));
            const props = {...getProps(refreshForm), refreshOnSelect: jest.fn().mockReturnValue(new Promise(() => undefined)), submit};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});
            const pressHeaderRight = () => getHeaderSubmit()?.().props.children.props.onPress();

            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            act(() => {
                pressHeaderRight();
            });
            act(() => {
                pressHeaderRight();
            });
            expect(submit).toHaveBeenCalledTimes(1);

            // The refresh's form lands while the submit is in flight.
            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            await act(async () => {
                failSubmit({error: {type: 'error', text: 'Try again'}});
            });
            expect(prevented()?.[0]).toBe(true);
        });

        it('should stop asking when a submit replaces the form with the next one', async () => {
            const submit = jest.fn().mockResolvedValue({data: {type: 'form'}});
            const props = {...getProps(gridForm), submit};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});

            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            expect(prevented()?.[0]).toBe(true);
            act(() => {
                getHeaderSubmit()?.().props.children.props.onPress();
            });
            await act(async () => {
                getHeaderSubmit()?.().props.children.props.onPress();
            });
            expect(submit).toHaveBeenCalledTimes(1);

            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            expect(prevented()?.[0]).toBe(false);
        });

        it('should keep asking when the user edits while a submit that replaces the form is in flight', async () => {
            const refreshForm = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order', refresh: true}]);
            let resolveSubmit: (value: unknown) => void = () => undefined;
            const submit = jest.fn().mockReturnValue(new Promise((resolve) => {
                resolveSubmit = resolve;
            }));
            const props = {...getProps(refreshForm), refreshOnSelect: jest.fn().mockReturnValue(new Promise(() => undefined)), submit};
            const {getByTestId, rerender} = renderWithEverything(<AppsFormComponent {...props}/>, {database, serverUrl});
            const pressHeaderRight = () => getHeaderSubmit()?.().props.children.props.onPress();

            openRow(getByTestId);
            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-9');
            });
            act(() => {
                pressHeaderRight();
            });
            act(() => {
                pressHeaderRight();
            });
            expect(submit).toHaveBeenCalledTimes(1);

            act(() => {
                mockFieldProps.cell_order.onChange('cell_order', 'SO-10');
            });
            await act(async () => {
                resolveSubmit({data: {type: 'form'}});
            });
            rerender(
                <AppsFormComponent
                    {...props}
                    form={{...props.form}}
                />,
            );
            expect(prevented()?.[0]).toBe(true);
        });
    });

    it('should show the fields of an unnamed section in the row view', () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order'},
            {type: 'collapsible',
                label: 'Address',
                collapsible_config: {fields: [
                    {name: 'street', type: 'text', label: 'Street', is_required: true},
                ]}} as AppField,
        ]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});
        expect(mockFieldProps.street).toBeUndefined();

        openRow(getByTestId);

        expect(mockFieldProps.street).toBeTruthy();
    });

    it('keeps a nameless row in a nameless grid reachable by its tree path', () => {
        // Both the grid and its single row collapsible have no name. The row must
        // still render and open so its fields are not silently dropped.
        const namelessForm: Partial<AppForm> = {
            fields: [{
                type: 'collapsible',
                label: 'Orders',
                collapsible_config: {
                    layout: 'grid',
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
        openRow(getByTestId, '::pos::0/0');

        expect(getByTestId('apps_form_row_detail.undefined')).toBeTruthy();
        expect(getLastHeaderOption('headerTitle')).toBe('Row');
    });

    it('should disable the cards while an upload elsewhere in the form is pending', () => {
        const form = oneRowForm([{name: 'cell_order', type: 'text', label: 'Order'}]);
        form.fields = [...(form.fields || []), {name: 'attachment', type: 'file', label: 'Attachment'} as AppField];
        const {getByTestId, queryByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        act(() => {
            mockFieldProps.attachment.setFieldUploading('attachment', true);
        });
        const card = getByTestId('apps_form_cards.row.row1');
        expect(card.props.accessibilityState).toEqual({disabled: true});
        openRow(getByTestId);
        expect(queryByTestId('apps_form_row_detail.row1')).toBeNull();

        act(() => {
            mockFieldProps.attachment.setFieldUploading('attachment', false);
        });
        openRow(getByTestId);
        expect(getByTestId('apps_form_row_detail.row1')).toBeTruthy();
    });

    it('should open a nameless row of a grid nested inside an open row', () => {
        const form = oneRowForm([
            {name: 'cell_order', type: 'text', label: 'Order'},
            {
                name: 'items',
                type: 'collapsible',
                label: 'Items',
                collapsible_config: {
                    layout: 'grid',
                    fields: [{type: 'collapsible', label: 'Item', collapsible_config: {fields: [{name: 'item_sku', type: 'text', label: 'SKU'}]}} as AppField],
                },
            } as AppField,
        ]);
        const {getByTestId} = renderWithEverything(<AppsFormComponent {...getProps(form)}/>, {database, serverUrl});

        openRow(getByTestId);

        // orders 0 > row1 0 > items 1 > item 0
        openRow(getByTestId, '::pos::0/0/1/0');
        expect(getLastHeaderOption('headerTitle')).toBe('Item');
    });

    // The five core themes the PR checklist requires us to verify against.
    const CORE_THEME_KEYS = Object.keys(Preferences.THEMES) as Array<keyof typeof Preferences.THEMES>;

    const themeForm = oneRowForm([
        {name: 'cell_order', type: 'text', label: 'Order', value: 'SO-1042'},
        {name: 'cell_status', type: 'radio', label: 'Status', value: 'shipped', options: [{label: 'Shipped', value: 'shipped'}]},
        {name: 'cell_weight', type: 'text', label: 'Weight', is_required: true},
    ]);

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

    it.each(CORE_THEME_KEYS)('paints the cards from the %s theme', (key) => {
        const theme = Preferences.THEMES[key];
        const {getByText, getByTestId} = renderGridInTheme(theme);

        const cardStyle = StyleSheet.flatten(getByTestId('apps_form_cards.row.row1').props.style);
        expect(cardStyle.backgroundColor).toBe(theme.centerChannelBg);
        expect(cardStyle.borderColor).toBe(changeOpacity(theme.centerChannelColor, 0.16));

        expect(StyleSheet.flatten(getByText('SO-1042').props.style).color).toBe(theme.centerChannelColor);
        expect(StyleSheet.flatten(getByText('Shipped').props.style).color).toBe(theme.buttonBg);
        expect(StyleSheet.flatten(getByText('Weight').props.style).color).toBe(changeOpacity(theme.centerChannelColor, 0.64));
        expect(StyleSheet.flatten(getByText('Not set').props.style).color).toBe(changeOpacity(theme.centerChannelColor, 0.48));

        const chevron = getByTestId('apps_form_cards.row.row1').findAll(
            (node) => StyleSheet.flatten(node.props.style)?.color === changeOpacity(theme.centerChannelColor, 0.64) && node.props.name === 'chevron-right',
        );
        expect(chevron.length).toBeGreaterThan(0);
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
        const formWithoutNotes = {title: 'Cargo', fields: formBefore.fields?.filter((f) => f.name !== 'notes')} as AppForm;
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
