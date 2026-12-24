// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {AppFieldTypes} from '@constants/apps';

import {
    collectFileIds,
    convertAppFormValuesToDialogSubmission,
    convertDialogElementToAppField,
    convertDialogToAppForm,
    flattenFileFieldValues,
    mergeFileFieldValues,
} from './dialog_conversion';
import {DialogElementTypes, flattenDialogElements} from './dialog_utils';

describe('dialog_conversion', () => {
    describe('convertAppFormValuesToDialogSubmission', () => {
        const mockElements: DialogElement[] = [
            {
                name: 'text_field',
                type: DialogElementTypes.TEXT,
                display_name: 'Text Field',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            },
            {
                name: 'number_field',
                type: DialogElementTypes.TEXT,
                subtype: 'number',
                display_name: 'Number Field',
                optional: true,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            },
            {
                name: 'select_field',
                type: DialogElementTypes.SELECT,
                display_name: 'Select Field',
                optional: true,
                options: [
                    {value: 'option1', text: 'Option 1'},
                    {value: 'option2', text: 'Option 2'},
                ],
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            },
            {
                name: 'radio_field',
                type: DialogElementTypes.RADIO,
                display_name: 'Radio Field',
                optional: false,
                options: [
                    {value: 'radio1', text: 'Radio 1'},
                    {value: 'radio2', text: 'Radio 2'},
                ],
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            },
            {
                name: 'bool_field',
                type: DialogElementTypes.BOOL,
                display_name: 'Boolean Field',
                optional: true,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            },
        ];

        it('should convert text field values correctly', () => {
            const values: AppFormValues = {
                text_field: 'user input text',
                number_field: '123',
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                text_field: 'user input text',
                number_field: 123, // Should be converted to number
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle empty number fields by omitting them', () => {
            const values: AppFormValues = {
                text_field: 'user input text',
                number_field: '', // Empty number field
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                text_field: 'user input text',

                // number_field should be omitted
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle null/undefined number fields by omitting them', () => {
            const values: AppFormValues = {
                text_field: 'user input text',
                number_field: null,
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                text_field: 'user input text',

                // number_field should be omitted
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle invalid number fields as strings', () => {
            const values: AppFormValues = {
                text_field: 'user input text',
                number_field: 'not a number',
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                text_field: 'user input text',
                number_field: 'not a number', // Should remain as string
            });
            expect(result.errors).toEqual([]);
        });

        it('should convert AppSelectOption objects to values', () => {
            const values: AppFormValues = {
                select_field: {label: 'Option 1', value: 'option1'},
                radio_field: {label: 'Radio 2', value: 'radio2'},
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                select_field: 'option1',
                radio_field: 'radio2',
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle string values for select/radio fields', () => {
            const values: AppFormValues = {
                select_field: 'option2',
                radio_field: 'radio1',
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                select_field: 'option2',
                radio_field: 'radio1',
            });
            expect(result.errors).toEqual([]);
        });

        it('should convert boolean values correctly', () => {
            const values: AppFormValues = {
                bool_field: true,
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                bool_field: true,
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle falsy boolean values', () => {
            const values: AppFormValues = {
                bool_field: false,
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                bool_field: false,
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle unknown field types as strings', () => {
            const elementsWithUnknown: DialogElement[] = [
                {
                    name: 'unknown_field',
                    type: 'unknown_type' as any,
                    display_name: 'Unknown Field',
                    optional: true,
                    default: '',
                    placeholder: '',
                    help_text: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    options: [],
                },
            ];

            const values: AppFormValues = {
                unknown_field: 'some value',
            };

            const result = convertAppFormValuesToDialogSubmission(values, elementsWithUnknown);

            expect(result.submission).toEqual({
                unknown_field: 'some value',
            });
            expect(result.errors).toEqual([]);
        });

        it('should report errors for fields not found in elements', () => {
            const values: AppFormValues = {
                text_field: 'valid field',
                nonexistent_field: 'invalid field',
            };

            const result = convertAppFormValuesToDialogSubmission(values, mockElements);

            expect(result.submission).toEqual({
                text_field: 'valid field',
            });
            expect(result.errors).toEqual(['Field nonexistent_field not found in dialog elements']);
        });

        it('should handle empty values object', () => {
            const result = convertAppFormValuesToDialogSubmission({}, mockElements);

            expect(result.submission).toEqual({});
            expect(result.errors).toEqual([]);
        });

        it('should handle empty elements array', () => {
            const values: AppFormValues = {
                some_field: 'some value',
            };

            const result = convertAppFormValuesToDialogSubmission(values, []);

            expect(result.submission).toEqual({});
            expect(result.errors).toEqual(['Field some_field not found in dialog elements']);
        });

        it('should handle multiselect AppSelectOption arrays', () => {
            const mockMultiselectElement: DialogElement = {
                name: 'multiselect_field',
                type: DialogElementTypes.SELECT,
                multiselect: true,
                display_name: 'Multi Select',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [
                    {value: 'opt1', text: 'Option 1'},
                    {value: 'opt2', text: 'Option 2'},
                    {value: 'opt3', text: 'Option 3'},
                ],
            };

            const values: AppFormValues = {
                multiselect_field: [
                    {label: 'Option 1', value: 'opt1'},
                    {label: 'Option 3', value: 'opt3'},
                ],
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockMultiselectElement]);

            expect(result.submission).toEqual({
                multiselect_field: 'opt1,opt3',
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle multiselect string arrays', () => {
            const mockMultiselectElement: DialogElement = {
                name: 'multiselect_field',
                type: DialogElementTypes.SELECT,
                multiselect: true,
                display_name: 'Multi Select',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [
                    {value: 'opt1', text: 'Option 1'},
                    {value: 'opt2', text: 'Option 2'},
                ],
            };

            const values: AppFormValues = {
                multiselect_field: ['opt1', 'opt2'] as any,
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockMultiselectElement]);

            expect(result.submission).toEqual({
                multiselect_field: 'opt1,opt2',
            });
            expect(result.errors).toEqual([]);
        });

        it('should handle empty multiselect arrays', () => {
            const mockMultiselectElement: DialogElement = {
                name: 'multiselect_field',
                type: DialogElementTypes.SELECT,
                multiselect: true,
                display_name: 'Multi Select',
                optional: true,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const values: AppFormValues = {
                multiselect_field: [],
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockMultiselectElement]);

            expect(result.submission).toEqual({
                multiselect_field: '',
            });
            expect(result.errors).toEqual([]);
        });

        it('should pass through checkbox_group array values unchanged', () => {
            const mockCheckboxGroupElement: DialogElement = {
                name: 'checkbox_group_field',
                type: DialogElementTypes.CHECKBOX_GROUP,
                display_name: 'Checkbox Group',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [
                    {value: 'opt1', text: 'Option 1'},
                    {value: 'opt2', text: 'Option 2'},
                ],
            };

            const values: AppFormValues = {
                checkbox_group_field: ['opt1', 'opt2'],
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockCheckboxGroupElement]);

            expect(result.submission).toEqual({
                checkbox_group_field: ['opt1', 'opt2'],
            });
            expect(result.errors).toEqual([]);
        });

        it('should pass through an empty checkbox_group array unchanged', () => {
            const mockCheckboxGroupElement: DialogElement = {
                name: 'checkbox_group_field',
                type: DialogElementTypes.CHECKBOX_GROUP,
                display_name: 'Checkbox Group',
                optional: true,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const values: AppFormValues = {
                checkbox_group_field: [],
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockCheckboxGroupElement]);

            expect(result.submission).toEqual({
                checkbox_group_field: [],
            });
            expect(result.errors).toEqual([]);
        });

        it('should pass through checkbox_matrix array values unchanged', () => {
            const mockCheckboxMatrixElement: DialogElement = {
                name: 'checkbox_matrix_field',
                type: DialogElementTypes.CHECKBOX_MATRIX,
                display_name: 'Checkbox Matrix',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
                matrix_config: {
                    rows: [{value: 'row1', text: 'Row 1'}],
                    columns: [{value: 'col1', text: 'Col 1'}],
                    row_selection: 'multiple',
                },
            };

            const values: AppFormValues = {
                checkbox_matrix_field: ['row1:col1'],
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockCheckboxMatrixElement]);

            expect(result.submission).toEqual({
                checkbox_matrix_field: ['row1:col1'],
            });
            expect(result.errors).toEqual([]);
        });

        it('should not affect single select with multiselect=false', () => {
            const mockSingleSelectElement: DialogElement = {
                name: 'single_select',
                type: DialogElementTypes.SELECT,
                multiselect: false,
                display_name: 'Single Select',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [
                    {value: 'opt1', text: 'Option 1'},
                ],
            };

            const values: AppFormValues = {
                single_select: {label: 'Option 1', value: 'opt1'},
            };

            const result = convertAppFormValuesToDialogSubmission(values, [mockSingleSelectElement]);

            expect(result.submission).toEqual({
                single_select: 'opt1',
            });
            expect(result.errors).toEqual([]);
        });

        it('should exclude action_button elements from the submission', () => {
            const actionButtonElement: DialogElement = {
                name: 'action_button_field',
                type: DialogElementTypes.ACTION_BUTTON,
                display_name: 'Open Child Dialog',
                optional: true,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
                action_button: {url: '/plugins/my-plugin/child-dialog'},
            };

            const values: AppFormValues = {
                text_field: 'user input text',
                action_button_field: 'irrelevant',
            };

            const result = convertAppFormValuesToDialogSubmission(values, [...mockElements, actionButtonElement]);

            expect(result.submission).toEqual({
                text_field: 'user input text',
            });
            expect(result.errors).toEqual([]);
        });

        it('should exclude preview elements from the submission', () => {
            const previewElement = {
                name: 'preview_field',
                type: DialogElementTypes.PREVIEW,
                preview_config: {file_id: 'abcdefghijklmnopqrstuvwxyz'},
            } as DialogElement;

            const values: AppFormValues = {
                text_field: 'user input text',
                preview_field: 'abcdefghijklmnopqrstuvwxyz',
            };

            const result = convertAppFormValuesToDialogSubmission(values, [...mockElements, previewElement]);

            expect(result.submission).toEqual({
                text_field: 'user input text',
            });
            expect(result.errors).toEqual([]);
        });

        it('should convert file element values to a comma-joined id string', () => {
            const fileElement: DialogElement = {
                name: 'attachment',
                type: DialogElementTypes.FILE,
                display_name: 'Attachment',
                optional: true,
                allow_multiple: true,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const values: AppFormValues = {
                attachment: 'file-id-1,file-id-2',
            };

            const result = convertAppFormValuesToDialogSubmission(values, [fileElement]);

            expect(result.submission).toEqual({attachment: 'file-id-1,file-id-2'});
            expect(result.errors).toEqual([]);
        });
    });

    describe('convertDialogElementToAppField', () => {
        it('should convert a file element and carry allow_multiple', () => {
            const element: DialogElement = {
                name: 'attachment',
                type: DialogElementTypes.FILE,
                display_name: 'Attachment',
                help_text: 'Upload files',
                placeholder: '',
                default: '',
                optional: true,
                allow_multiple: true,
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const result = convertDialogElementToAppField(element);

            expect(result.type).toBe('file');
            expect(result.allow_multiple).toBe(true);
            expect(result.is_required).toBe(false);
            expect(result.label).toBe('Attachment');
        });

        it('should convert text element correctly', () => {
            const element: DialogElement = {
                name: 'text_field',
                type: DialogElementTypes.TEXT,
                display_name: 'Text Field',
                help_text: 'Enter some text',
                placeholder: 'Type here',
                default: 'default value',
                optional: false,
                min_length: 5,
                max_length: 100,
                data_source: '',
                options: [],
            };

            const result = convertDialogElementToAppField(element);

            expect(result).toEqual({
                name: 'text_field',
                type: 'text',
                is_required: true,
                label: 'Text Field',
                description: 'Enter some text',
                position: 0,
                hint: 'Type here',
                value: 'default value',
                min_length: 5,
                max_length: 100,
            });
        });

        it('should convert textarea element correctly', () => {
            const element: DialogElement = {
                name: 'textarea_field',
                type: DialogElementTypes.TEXTAREA,
                display_name: 'Textarea Field',
                help_text: 'Enter multiple lines',
                optional: true,
                min_length: 10,
                max_length: 500,
                default: '',
                placeholder: '',
                data_source: '',
                options: [],
            };

            const result = convertDialogElementToAppField(element);

            expect(result).toEqual({
                name: 'textarea_field',
                type: 'text',
                is_required: false,
                label: 'Textarea Field',
                description: 'Enter multiple lines',
                position: 0,
                subtype: 'textarea',
                min_length: 10,
                max_length: 500,
            });
        });

        it('should convert select element correctly', () => {
            const element: DialogElement = {
                name: 'select_field',
                type: DialogElementTypes.SELECT,
                display_name: 'Select Field',
                help_text: 'Choose an option',
                optional: true,
                options: [
                    {value: 'opt1', text: 'Option 1'},
                    {value: 'opt2', text: 'Option 2'},
                ],
                default: 'opt1',
                placeholder: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            };

            const result = convertDialogElementToAppField(element);

            expect(result).toEqual({
                name: 'select_field',
                type: 'static_select',
                is_required: false,
                label: 'Select Field',
                description: 'Choose an option',
                position: 0,
                value: 'opt1',
                options: [
                    {label: 'Option 1', value: 'opt1'},
                    {label: 'Option 2', value: 'opt2'},
                ],
            });
        });

        it('should convert multiselect element correctly', () => {
            const element: DialogElement = {
                name: 'multiselect_field',
                type: DialogElementTypes.SELECT,
                display_name: 'Multiselect Field',
                help_text: 'Choose multiple options',
                optional: false,
                multiselect: true,
                options: [
                    {value: 'opt1', text: 'Option 1'},
                    {value: 'opt2', text: 'Option 2'},
                    {value: 'opt3', text: 'Option 3'},
                ],
                default: 'opt1,opt3',
                placeholder: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            };

            const result = convertDialogElementToAppField(element);

            expect(result).toEqual({
                name: 'multiselect_field',
                type: 'static_select',
                is_required: true,
                label: 'Multiselect Field',
                description: 'Choose multiple options',
                position: 0,
                value: 'opt1,opt3',
                multiselect: true,
                options: [
                    {label: 'Option 1', value: 'opt1'},
                    {label: 'Option 2', value: 'opt2'},
                    {label: 'Option 3', value: 'opt3'},
                ],
            });
        });

        it('should convert radio element correctly', () => {
            const element: DialogElement = {
                name: 'radio_field',
                type: DialogElementTypes.RADIO,
                display_name: 'Radio Field',
                help_text: 'Choose one',
                optional: false,
                options: [
                    {value: 'radio1', text: 'Radio Option 1'},
                    {value: 'radio2', text: 'Radio Option 2'},
                ],
                default: 'radio2',
                placeholder: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            };

            const result = convertDialogElementToAppField(element);

            expect(result).toEqual({
                name: 'radio_field',
                type: 'radio',
                is_required: true,
                label: 'Radio Field',
                description: 'Choose one',
                position: 0,
                value: 'radio2',
                options: [
                    {label: 'Radio Option 1', value: 'radio1'},
                    {label: 'Radio Option 2', value: 'radio2'},
                ],
            });
        });

        it('should convert boolean element correctly', () => {
            const element: DialogElement = {
                name: 'bool_field',
                type: DialogElementTypes.BOOL,
                display_name: 'Boolean Field',
                help_text: 'Check if applicable',
                optional: true,
                default: 'true',
                placeholder: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const result = convertDialogElementToAppField(element);

            expect(result).toEqual({
                name: 'bool_field',
                type: 'bool',
                is_required: false,
                label: 'Boolean Field',
                description: 'Check if applicable',
                position: 0,
                value: 'true',
            });
        });

        it('should carry action_button_url and action_button_context for action_button elements', () => {
            const element: DialogElement = {
                name: 'action_button_field',
                type: DialogElementTypes.ACTION_BUTTON,
                display_name: 'Open Child Dialog',
                help_text: '',
                optional: true,
                default: '',
                placeholder: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
                action_button: {
                    url: '/plugins/my-plugin/child-dialog',
                    context: {parent_id: '123'},
                },
            };

            const result = convertDialogElementToAppField(element);

            expect(result.type).toBe('action_button');
            expect(result.action_button_url).toBe('/plugins/my-plugin/child-dialog');
            expect(result.action_button_context).toEqual({parent_id: '123'});
        });

        describe('preview elements', () => {
            const preview = {
                name: 'load_plan',
                type: DialogElementTypes.PREVIEW,
                preview_config: {file_id: 'abcdefghijklmnopqrstuvwxyz'},
            } as DialogElement;

            it('should carry the file ID as preview_file_id, not as a value to submit', () => {
                const result = convertDialogElementToAppField(preview);

                expect(result.type).toBe(AppFieldTypes.PREVIEW);
                expect(result.preview_file_id).toBe('abcdefghijklmnopqrstuvwxyz');
                expect(result.value).toBeUndefined();
            });

            it('should never mark a preview as required', () => {
                expect(convertDialogElementToAppField({...preview, optional: false}).is_required).toBe(false);
            });

            it('should carry subtype and max_height', () => {
                const result = convertDialogElementToAppField({
                    ...preview,
                    subtype: 'first_page',
                    preview_config: {file_id: 'abcdefghijklmnopqrstuvwxyz', max_height: 250},
                } as DialogElement);

                expect(result.subtype).toBe('first_page');
                expect(result.preview_max_height).toBe(250);
            });

            it('should leave out a max_height of 0, which means the default', () => {
                expect(convertDialogElementToAppField({...preview, preview_config: {file_id: 'abcdefghijklmnopqrstuvwxyz', max_height: 0}}).preview_max_height).toBeUndefined();
            });

            it('should show nothing for a preview with no preview_config file_id', () => {
                expect(convertDialogElementToAppField({...preview, preview_config: undefined}).preview_file_id).toBeUndefined();
            });

            it('should allow a preview without a display_name', () => {
                expect(convertDialogElementToAppField(preview).label).toBeUndefined();
            });
        });

        it('should not mark action_button elements as required when optional is omitted', () => {
            const element = {
                name: 'action_button_field',
                type: DialogElementTypes.ACTION_BUTTON,
                display_name: 'Open Child Dialog',
                action_button: {url: '/plugins/my-plugin/child-dialog'},
            } as DialogElement;

            const result = convertDialogElementToAppField(element);

            expect(result.is_required).toBe(false);
        });

        it('should handle elements without options', () => {
            const element: DialogElement = {
                name: 'text_field',
                type: DialogElementTypes.TEXT,
                display_name: 'Text Field',
                optional: false,
                options: [],
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            };

            const result = convertDialogElementToAppField(element);

            expect(result.options).toBeUndefined();
            expect(result.type).toBe('text');
        });

        it('should handle empty options array', () => {
            const element: DialogElement = {
                name: 'select_field',
                type: DialogElementTypes.SELECT,
                display_name: 'Select Field',
                optional: false,
                options: [],
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
            };

            const result = convertDialogElementToAppField(element);

            expect(result.options).toEqual([]);
        });

        it('should not add hint when placeholder is empty', () => {
            const element: DialogElement = {
                name: 'text_field',
                type: DialogElementTypes.TEXT,
                display_name: 'Text Field',
                optional: false,
                placeholder: '',
                default: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const result = convertDialogElementToAppField(element);

            expect(result.hint).toBeUndefined();
        });

        it('should not add value when default is empty', () => {
            const element: DialogElement = {
                name: 'text_field',
                type: DialogElementTypes.TEXT,
                display_name: 'Text Field',
                optional: false,
                default: '',
                placeholder: '',
                help_text: '',
                min_length: 0,
                max_length: 0,
                data_source: '',
                options: [],
            };

            const result = convertDialogElementToAppField(element);

            expect(result.value).toBeUndefined();
        });

        describe('checkbox_group and checkbox_matrix conversion', () => {
            it('should parse a comma-separated default into an array for checkbox_group', () => {
                const element: DialogElement = {
                    name: 'checkbox_group_field',
                    type: DialogElementTypes.CHECKBOX_GROUP,
                    display_name: 'Checkbox Group',
                    help_text: '',
                    optional: true,
                    options: [
                        {value: 'opt1', text: 'Option 1'},
                        {value: 'opt2', text: 'Option 2'},
                    ],
                    default: 'opt1, opt2',
                    placeholder: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                };

                const result = convertDialogElementToAppField(element);

                expect(result.value).toEqual(['opt1', 'opt2']);
                expect(result.options).toEqual([
                    {label: 'Option 1', value: 'opt1'},
                    {label: 'Option 2', value: 'opt2'},
                ]);
            });

            it('should default checkbox_group value to an empty array when default is absent', () => {
                const element: DialogElement = {
                    name: 'checkbox_group_field',
                    type: DialogElementTypes.CHECKBOX_GROUP,
                    display_name: 'Checkbox Group',
                    help_text: '',
                    optional: true,
                    options: [],
                    default: '',
                    placeholder: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                };

                const result = convertDialogElementToAppField(element);

                expect(result.value).toEqual([]);
            });

            it('should parse a semicolon-separated default into an array for checkbox_matrix', () => {
                const element: DialogElement = {
                    name: 'checkbox_matrix_field',
                    type: DialogElementTypes.CHECKBOX_MATRIX,
                    display_name: 'Checkbox Matrix',
                    help_text: '',
                    optional: true,
                    options: [],
                    default: 'row1:col1,col2; row2:col3',
                    placeholder: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    matrix_config: {
                        rows: [
                            {value: 'row1', text: 'Row 1'},
                            {value: 'row2', text: 'Row 2'},
                        ],
                        columns: [
                            {value: 'col1', text: 'Col 1'},
                            {value: 'col2', text: 'Col 2'},
                            {value: 'col3', text: 'Col 3'},
                        ],
                        row_selection: 'multiple',
                    },
                };

                const result = convertDialogElementToAppField(element);

                expect(result.value).toEqual(['row1:col1,col2', 'row2:col3']);
                expect(result.matrix_config).toEqual({
                    rows: [
                        {label: 'Row 1', value: 'row1'},
                        {label: 'Row 2', value: 'row2'},
                    ],
                    columns: [
                        {label: 'Col 1', value: 'col1'},
                        {label: 'Col 2', value: 'col2'},
                        {label: 'Col 3', value: 'col3'},
                    ],
                    row_selection: 'multiple',
                });
            });

            it('should default checkbox_matrix row_selection to multiple when absent', () => {
                const element: DialogElement = {
                    name: 'checkbox_matrix_field',
                    type: DialogElementTypes.CHECKBOX_MATRIX,
                    display_name: 'Checkbox Matrix',
                    help_text: '',
                    optional: true,
                    options: [],
                    default: '',
                    placeholder: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    matrix_config: {
                        rows: [{value: 'row1', text: 'Row 1'}],
                        columns: [{value: 'col1', text: 'Col 1'}],
                    },
                };

                const result = convertDialogElementToAppField(element);

                expect(result.matrix_config?.row_selection).toBe('multiple');
                expect(result.value).toEqual([]);
            });

            it('should pass through label_position when set to before or after', () => {
                const baseElement: DialogElement = {
                    name: 'bool_field',
                    type: DialogElementTypes.BOOL,
                    display_name: 'Boolean Field',
                    help_text: '',
                    optional: true,
                    options: [],
                    default: '',
                    placeholder: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                };

                expect(convertDialogElementToAppField({...baseElement, label_position: 'before'}).label_position).toBe('before');
                expect(convertDialogElementToAppField({...baseElement, label_position: 'after'}).label_position).toBe('after');
                expect(convertDialogElementToAppField(baseElement).label_position).toBeUndefined();
            });
        });

        describe('datetime configuration preservation', () => {
            const datetimeConfig = {
                time_interval: 15,
                location_timezone: 'America/New_York',
                allow_manual_time_entry: true,
            };

            it('should preserve min_date, max_date, time_interval, and datetime_config for date elements', () => {
                const element: DialogElement = {
                    name: 'date_field',
                    type: DialogElementTypes.DATE,
                    display_name: 'Date Field',
                    optional: false,
                    default: '',
                    placeholder: '',
                    help_text: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    options: [],
                    min_date: '2026-01-01',
                    max_date: '2026-12-31',
                    time_interval: 30,
                    datetime_config: datetimeConfig,
                };

                const result = convertDialogElementToAppField(element);

                expect(result.min_date).toBe('2026-01-01');
                expect(result.max_date).toBe('2026-12-31');
                expect(result.time_interval).toBe(30);
                expect(result.datetime_config).toEqual(datetimeConfig);
            });

            it('should preserve min_date, max_date, time_interval, and datetime_config for datetime elements', () => {
                const element: DialogElement = {
                    name: 'datetime_field',
                    type: DialogElementTypes.DATETIME,
                    display_name: 'Datetime Field',
                    optional: true,
                    default: '',
                    placeholder: '',
                    help_text: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    options: [],
                    min_date: 'today',
                    max_date: '+30d',
                    time_interval: 60,
                    datetime_config: datetimeConfig,
                };

                const result = convertDialogElementToAppField(element);

                expect(result.min_date).toBe('today');
                expect(result.max_date).toBe('+30d');
                expect(result.time_interval).toBe(60);
                expect(result.datetime_config).toEqual(datetimeConfig);
            });

            it('should leave datetime-only fields undefined when not set on date element', () => {
                const element: DialogElement = {
                    name: 'date_field',
                    type: DialogElementTypes.DATE,
                    display_name: 'Date Field',
                    optional: false,
                    default: '',
                    placeholder: '',
                    help_text: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    options: [],
                };

                const result = convertDialogElementToAppField(element);

                expect(result.min_date).toBeUndefined();
                expect(result.max_date).toBeUndefined();
                expect(result.time_interval).toBeUndefined();
                expect(result.datetime_config).toBeUndefined();
            });

            it('should NOT copy min_date, max_date, time_interval, or datetime_config for text elements even if present', () => {
                const element: DialogElement = {
                    name: 'text_field',
                    type: DialogElementTypes.TEXT,
                    display_name: 'Text Field',
                    optional: false,
                    default: '',
                    placeholder: '',
                    help_text: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    options: [],
                    min_date: '2026-01-01',
                    max_date: '2026-12-31',
                    time_interval: 15,
                    datetime_config: datetimeConfig,
                } as DialogElement;

                const result = convertDialogElementToAppField(element);

                expect(result.min_date).toBeUndefined();
                expect(result.max_date).toBeUndefined();
                expect(result.time_interval).toBeUndefined();
                expect(result.datetime_config).toBeUndefined();
            });

            it('should NOT copy datetime props for select elements', () => {
                const element: DialogElement = {
                    name: 'select_field',
                    type: DialogElementTypes.SELECT,
                    display_name: 'Select Field',
                    optional: true,
                    default: '',
                    placeholder: '',
                    help_text: '',
                    min_length: 0,
                    max_length: 0,
                    data_source: '',
                    options: [{value: 'a', text: 'A'}],
                    min_date: '2026-01-01',
                    max_date: '2026-12-31',
                    time_interval: 15,
                    datetime_config: datetimeConfig,
                } as DialogElement;

                const result = convertDialogElementToAppField(element);

                expect(result.min_date).toBeUndefined();
                expect(result.max_date).toBeUndefined();
                expect(result.time_interval).toBeUndefined();
                expect(result.datetime_config).toBeUndefined();
            });
        });
    });

    describe('convertDialogToAppForm', () => {
        const mockConfig: InteractiveDialogConfig = {
            app_id: 'test-app',
            dialog: {
                callback_id: 'test-callback',
                title: 'Test Dialog',
                introduction_text: 'Please fill out the form',
                elements: [
                    {
                        name: 'text_field',
                        type: DialogElementTypes.TEXT,
                        display_name: 'Text Field',
                        help_text: 'Enter some text',
                        optional: false,
                        default: 'default text',
                        placeholder: '',
                        min_length: 0,
                        max_length: 0,
                        data_source: '',
                        options: [],
                    },
                    {
                        name: 'select_field',
                        type: DialogElementTypes.SELECT,
                        display_name: 'Select Field',
                        help_text: 'Choose an option',
                        optional: true,
                        options: [
                            {value: 'opt1', text: 'Option 1'},
                            {value: 'opt2', text: 'Option 2'},
                        ],
                        default: '',
                        placeholder: '',
                        min_length: 0,
                        max_length: 0,
                        data_source: '',
                    },
                ],
                submit_label: 'Submit',
                state: 'test-state',
                notify_on_cancel: false,
            },
            url: 'https://test.com/dialog',
            trigger_id: 'test-trigger-id',
        };

        it('should pass submit_buttons through so the named select renders as submit buttons', () => {
            const result = convertDialogToAppForm({...mockConfig, dialog: {...mockConfig.dialog, submit_buttons: 'select_field'}});

            expect(result.submit_buttons).toBe('select_field');
        });

        it('should convert dialog config to app form correctly', () => {
            const result = convertDialogToAppForm(mockConfig);

            expect(result).toEqual({
                title: 'Test Dialog',
                header: 'Please fill out the form',
                fields: [
                    {
                        name: 'text_field',
                        type: 'text',
                        is_required: true,
                        label: 'Text Field',
                        description: 'Enter some text',
                        position: 0,
                        value: 'default text',
                        min_length: 0,
                        max_length: 0,
                    },
                    {
                        name: 'select_field',
                        type: 'static_select',
                        is_required: false,
                        label: 'Select Field',
                        description: 'Choose an option',
                        position: 1,
                        options: [
                            {label: 'Option 1', value: 'opt1'},
                            {label: 'Option 2', value: 'opt2'},
                        ],
                    },
                ],
                submit_buttons: undefined,
                submit_label: 'Submit',
                source: undefined,
                submit: {
                    path: '/dialog/submit',
                    expand: {},
                },
            });
        });

        it('should handle dialog without elements', () => {
            const configWithoutElements = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    elements: [],
                },
            };

            const result = convertDialogToAppForm(configWithoutElements);

            expect(result.fields).toEqual([]);
        });

        it('should handle dialog with empty elements array', () => {
            const configWithEmptyElements = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    elements: [],
                },
            };

            const result = convertDialogToAppForm(configWithEmptyElements);

            expect(result.fields).toEqual([]);
        });

        it('should handle dialog without introduction text', () => {
            const configWithoutIntro = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    introduction_text: '',
                },
            };

            const result = convertDialogToAppForm(configWithoutIntro);

            expect(result.header).toBeUndefined();
        });

        it('should set correct position for each field', () => {
            const configWithManyFields = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    elements: [
                        {
                            name: 'field1',
                            type: DialogElementTypes.TEXT,
                            display_name: 'Field 1',
                            optional: false,
                            default: '',
                            placeholder: '',
                            help_text: '',
                            min_length: 0,
                            max_length: 0,
                            data_source: '',
                            options: [],
                        },
                        {
                            name: 'field2',
                            type: DialogElementTypes.TEXT,
                            display_name: 'Field 2',
                            optional: false,
                            default: '',
                            placeholder: '',
                            help_text: '',
                            min_length: 0,
                            max_length: 0,
                            data_source: '',
                            options: [],
                        },
                        {
                            name: 'field3',
                            type: DialogElementTypes.TEXT,
                            display_name: 'Field 3',
                            optional: false,
                            default: '',
                            placeholder: '',
                            help_text: '',
                            min_length: 0,
                            max_length: 0,
                            data_source: '',
                            options: [],
                        },
                    ],
                },
            };

            const result = convertDialogToAppForm(configWithManyFields as InteractiveDialogConfig);

            expect(result.fields![0].position).toBe(0);
            expect(result.fields![1].position).toBe(1);
            expect(result.fields![2].position).toBe(2);
        });

        it('should always have the same submit structure', () => {
            const result = convertDialogToAppForm(mockConfig);

            expect(result.submit).toEqual({
                path: '/dialog/submit',
                expand: {},
            });
            expect(result.submit_buttons).toBeUndefined();
            expect(result.source).toBeUndefined();
        });

        it('should set source when fields have refresh enabled', () => {
            const configWithRefreshField = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    elements: [
                        ...mockConfig.dialog.elements,
                        {
                            name: 'refresh_field',
                            type: DialogElementTypes.SELECT,
                            display_name: 'Refresh Field',
                            help_text: 'This field triggers refresh',
                            optional: false,
                            refresh: true,
                            options: [
                                {value: 'option1', text: 'Option 1'},
                            ],
                            default: '',
                            placeholder: '',
                            min_length: 0,
                            max_length: 0,
                            data_source: '',
                        },
                    ],
                },
            };

            const result = convertDialogToAppForm(configWithRefreshField as InteractiveDialogConfig);

            expect(result.source).toEqual({
                path: '/dialog/refresh',
                expand: {},
            });
        });

        it('should set source when a refresh field is nested inside a collapsible section', () => {
            const configWithNestedRefresh = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    elements: [
                        {
                            name: 'section',
                            type: DialogElementTypes.COLLAPSIBLE,
                            display_name: 'Section',
                            collapsible_config: {
                                elements: [
                                    {
                                        name: 'refresh_field',
                                        type: DialogElementTypes.SELECT,
                                        display_name: 'Refresh Field',
                                        refresh: true,
                                        options: [{value: 'option1', text: 'Option 1'}],
                                        optional: false,
                                        default: '',
                                        placeholder: '',
                                        help_text: '',
                                        min_length: 0,
                                        max_length: 0,
                                        data_source: '',
                                    },
                                ],
                            },
                        },
                    ],
                },
            };

            const result = convertDialogToAppForm(configWithNestedRefresh as InteractiveDialogConfig);

            expect(result.source).toEqual({
                path: '/dialog/refresh',
                expand: {},
            });
        });

        it('should set source when source_url is provided', () => {
            const configWithSourceUrl = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    source_url: 'https://example.com/refresh',
                },
            };

            const result = convertDialogToAppForm(configWithSourceUrl);

            expect(result.source).toEqual({
                path: 'https://example.com/refresh',
                expand: {},
            });
        });

        it('should prioritize source_url over default refresh path', () => {
            const configWithBoth = {
                ...mockConfig,
                dialog: {
                    ...mockConfig.dialog,
                    source_url: 'https://example.com/custom-refresh',
                    elements: [
                        {
                            name: 'refresh_field',
                            type: DialogElementTypes.SELECT,
                            display_name: 'Refresh Field',
                            refresh: true,
                            options: [],
                            optional: false,
                            default: '',
                            placeholder: '',
                            help_text: '',
                            min_length: 0,
                            max_length: 0,
                            data_source: '',
                        },
                    ],
                },
            };

            const result = convertDialogToAppForm(configWithBoth as InteractiveDialogConfig);

            expect(result.source).toEqual({
                path: 'https://example.com/custom-refresh',
                expand: {},
            });
        });
    });

    describe('collapsible sections (interactive dialog → AppForm → submission)', () => {
        it('converts a collapsible element into a collapsible AppField with recursively converted children', () => {
            const element: DialogElement = {
                name: 'contact_section',
                type: DialogElementTypes.COLLAPSIBLE,
                display_name: 'Contact Info',
                collapsible_config: {
                    elements: [
                        {name: 'email', type: DialogElementTypes.TEXT, display_name: 'Email', optional: true} as DialogElement,
                        {name: 'priority', type: DialogElementTypes.SELECT, display_name: 'Priority', optional: false, options: [{text: 'High', value: 'high'}]} as DialogElement,
                    ],
                },
            } as DialogElement;

            const field = convertDialogElementToAppField(element);

            expect(field.type).toBe('collapsible');
            expect(field.name).toBe('contact_section');
            expect(field.label).toBe('Contact Info');
            expect(field.collapsible_config?.fields).toHaveLength(2);
            expect(field.collapsible_config?.fields?.[0]).toMatchObject({name: 'email', type: 'text', is_required: false});
            expect(field.collapsible_config?.fields?.[1]).toMatchObject({name: 'priority', type: 'static_select', is_required: true});
            expect(field.collapsible_config?.fields?.[1].options).toEqual([{label: 'High', value: 'high'}]);
        });

        it('maps collapsed/borderless to expanded/bordered (inverted), defaulting to expanded + bordered', () => {
            const defaults = convertDialogElementToAppField({
                name: 's',
                type: DialogElementTypes.COLLAPSIBLE,
                display_name: 'S',
                collapsible_config: {elements: [] as DialogElement[]},
            } as DialogElement);
            expect(defaults.collapsible_config?.expanded).toBe(true);
            expect(defaults.collapsible_config?.bordered).toBe(true);

            const explicit = convertDialogElementToAppField({
                name: 's',
                type: DialogElementTypes.COLLAPSIBLE,
                display_name: 'S',
                collapsible_config: {elements: [] as DialogElement[], collapsed: true, borderless: true},
            } as DialogElement);
            expect(explicit.collapsible_config?.expanded).toBe(false);
            expect(explicit.collapsible_config?.bordered).toBe(false);
        });

        it('converts nested (depth-2) collapsible sections recursively', () => {
            const field = convertDialogElementToAppField({
                name: 'outer',
                type: DialogElementTypes.COLLAPSIBLE,
                display_name: 'Outer',
                collapsible_config: {
                    elements: [{
                        name: 'inner',
                        type: DialogElementTypes.COLLAPSIBLE,
                        display_name: 'Inner',
                        collapsible_config: {
                            elements: [{name: 'deep', type: DialogElementTypes.TEXT, display_name: 'Deep', optional: true} as DialogElement],
                        },
                    } as DialogElement],
                },
            } as DialogElement);

            const inner = field.collapsible_config?.fields?.[0];
            expect(inner?.type).toBe('collapsible');
            expect(inner?.collapsible_config?.fields?.[0]).toMatchObject({name: 'deep', type: 'text'});
        });

        it('places a top-level collapsible field at its element index via convertDialogToAppForm', () => {
            const form = convertDialogToAppForm({
                dialog: {
                    title: 'T',
                    elements: [
                        {name: 'name', type: DialogElementTypes.TEXT, display_name: 'Full Name', optional: false} as DialogElement,
                        {name: 'contact_section', type: DialogElementTypes.COLLAPSIBLE, display_name: 'Contact Info', collapsible_config: {elements: [{name: 'email', type: DialogElementTypes.TEXT, display_name: 'Email', optional: true} as DialogElement]}} as DialogElement,
                    ],
                },
            } as InteractiveDialogConfig);

            expect(form.fields?.[0]).toMatchObject({name: 'name', position: 0});
            expect(form.fields?.[1]).toMatchObject({name: 'contact_section', type: 'collapsible', position: 1});
        });

        it('submits values from fields nested in a collapsible once the elements are flattened', () => {
            const elements: DialogElement[] = [
                {name: 'name', type: DialogElementTypes.TEXT, display_name: 'Full Name', optional: false} as DialogElement,
                {
                    name: 'contact_section',
                    type: DialogElementTypes.COLLAPSIBLE,
                    display_name: 'Contact Info',
                    collapsible_config: {
                        elements: [
                            {name: 'email', type: DialogElementTypes.TEXT, display_name: 'Email', optional: true} as DialogElement,
                            {name: 'priority', type: DialogElementTypes.SELECT, display_name: 'Priority', optional: true, options: [{text: 'High', value: 'high'}]} as DialogElement,
                            {name: 'notify', type: DialogElementTypes.BOOL, display_name: 'Notify', optional: true} as DialogElement,
                        ],
                    },
                } as DialogElement,
            ];

            // The form holds a flat value map keyed by field name (select as an AppSelectOption).
            const values: AppFormValues = {
                name: 'Jane Doe',
                email: 'jane@example.com',
                priority: {label: 'High', value: 'high'},
                notify: true,
            };

            const {submission, errors} = convertAppFormValuesToDialogSubmission(values, flattenDialogElements(elements));

            expect(errors).toEqual([]);
            expect(submission).toEqual({
                name: 'Jane Doe',
                email: 'jane@example.com',
                priority: 'high',
                notify: true,
            });
        });

        it('drops nested values with an error when the elements are NOT flattened (documents why the adapter flattens)', () => {
            const elements: DialogElement[] = [
                {
                    name: 'contact_section',
                    type: DialogElementTypes.COLLAPSIBLE,
                    display_name: 'Contact Info',
                    collapsible_config: {
                        elements: [{name: 'email', type: DialogElementTypes.TEXT, display_name: 'Email', optional: true} as DialogElement],
                    },
                } as DialogElement,
            ];

            const {submission, errors} = convertAppFormValuesToDialogSubmission({email: 'jane@example.com'}, elements);

            expect(submission.email).toBeUndefined();
            expect(errors).toEqual(['Field email not found in dialog elements']);
        });

        it('defaults a collapsible with no collapsible_config to an empty, expanded, bordered section', () => {
            const field = convertDialogElementToAppField({
                name: 'bare',
                type: DialogElementTypes.COLLAPSIBLE,
                display_name: 'Bare',
            } as DialogElement);

            expect(field.type).toBe('collapsible');
            expect(field.collapsible_config).toEqual({
                fields: [],
                expanded: true,
                bordered: true,
            });
        });

        it('uses the element name as the label fallback surface (label mirrors display_name, even when empty)', () => {
            const field = convertDialogElementToAppField({
                name: 'sec',
                type: DialogElementTypes.COLLAPSIBLE,
                display_name: '',
                collapsible_config: {elements: [] as DialogElement[]},
            } as DialogElement);

            // The converter copies display_name verbatim; the component owns the
            // name-fallback for the visible label.
            expect(field.label).toBe('');
            expect(field.name).toBe('sec');
        });

        it('preserves sibling top-level collapsibles with correct positions via convertDialogToAppForm', () => {
            const form = convertDialogToAppForm({
                dialog: {
                    title: 'T',
                    elements: [
                        {name: 'sec_a', type: DialogElementTypes.COLLAPSIBLE, display_name: 'A', collapsible_config: {elements: [{name: 'a1', type: DialogElementTypes.TEXT, display_name: 'A1', optional: true} as DialogElement]}} as DialogElement,
                        {name: 'sec_b', type: DialogElementTypes.COLLAPSIBLE, display_name: 'B', collapsible_config: {elements: [{name: 'b1', type: DialogElementTypes.TEXT, display_name: 'B1', optional: true} as DialogElement]}} as DialogElement,
                    ],
                },
            } as InteractiveDialogConfig);

            expect(form.fields).toHaveLength(2);
            expect(form.fields?.[0]).toMatchObject({name: 'sec_a', type: 'collapsible', position: 0});
            expect(form.fields?.[1]).toMatchObject({name: 'sec_b', type: 'collapsible', position: 1});

            // Nested children keep their own converted shape; positions are only set at the top level.
            expect(form.fields?.[0].collapsible_config?.fields?.[0]).toMatchObject({name: 'a1', type: 'text'});
        });

        it('converts nested select and bool leaves inside a collapsible (round-trips through submission)', () => {
            const elements: DialogElement[] = [
                {
                    name: 'prefs',
                    type: DialogElementTypes.COLLAPSIBLE,
                    display_name: 'Preferences',
                    collapsible_config: {
                        elements: [
                            {name: 'severity', type: DialogElementTypes.SELECT, display_name: 'Severity', optional: false, options: [{text: 'Low', value: 'low'}, {text: 'High', value: 'high'}]} as DialogElement,
                            {name: 'silent', type: DialogElementTypes.BOOL, display_name: 'Silent', optional: true} as DialogElement,
                        ],
                    },
                } as DialogElement,
            ];

            const {submission, errors} = convertAppFormValuesToDialogSubmission(
                {severity: {label: 'High', value: 'high'}, silent: false},
                flattenDialogElements(elements),
            );

            expect(errors).toEqual([]);
            expect(submission).toEqual({severity: 'high', silent: false});
        });

        it('carries deeply nested (depth-3) leaf values into submission once flattened', () => {
            const elements: DialogElement[] = [
                {
                    name: 'l1',
                    type: DialogElementTypes.COLLAPSIBLE,
                    display_name: 'L1',
                    collapsible_config: {
                        elements: [
                            {
                                name: 'l2',
                                type: DialogElementTypes.COLLAPSIBLE,
                                display_name: 'L2',
                                collapsible_config: {
                                    elements: [
                                        {
                                            name: 'l3',
                                            type: DialogElementTypes.COLLAPSIBLE,
                                            display_name: 'L3',
                                            collapsible_config: {elements: [{name: 'deep', type: DialogElementTypes.TEXT, display_name: 'Deep', optional: true} as DialogElement]},
                                        } as DialogElement,
                                    ],
                                },
                            } as DialogElement,
                        ],
                    },
                } as DialogElement,
            ];

            const {submission, errors} = convertAppFormValuesToDialogSubmission({deep: 'value'}, flattenDialogElements(elements));

            expect(errors).toEqual([]);
            expect(submission).toEqual({deep: 'value'});
        });
    });

    describe('collectFileIds', () => {
        const fileEl = (name: string): DialogElement => ({
            name,
            type: DialogElementTypes.FILE,
            display_name: '',
            subtype: undefined,
            default: '',
            placeholder: '',
            help_text: '',
            optional: true,
            min_length: 0,
            max_length: 0,
            data_source: '',
            options: [],
        });

        it('collects and trims comma-joined IDs from FILE elements', () => {
            expect(collectFileIds({f1: ' a , b ,c'}, [fileEl('f1')])).toEqual(['a', 'b', 'c']);
        });

        it('collects across multiple FILE fields', () => {
            expect(collectFileIds({f1: 'a,b', f2: 'c'}, [fileEl('f1'), fileEl('f2')])).toEqual(['a', 'b', 'c']);
        });

        it('deduplicates repeated IDs', () => {
            expect(collectFileIds({f1: 'a,a', f2: 'a,b'}, [fileEl('f1'), fileEl('f2')])).toEqual(['a', 'b']);
        });

        it('ignores non-FILE elements and empty values', () => {
            const textEl: DialogElement = {...fileEl('t1'), type: DialogElementTypes.TEXT};
            expect(collectFileIds({t1: 'x,y', f1: ''}, [textEl, fileEl('f1')])).toEqual([]);
        });

        it('returns an empty array when elements is omitted', () => {
            expect(collectFileIds({f1: 'a'})).toEqual([]);
        });
    });

    describe('mergeFileFieldValues', () => {
        const fileEl = (name: string): DialogElement => ({
            name,
            type: DialogElementTypes.FILE,
            display_name: '',
            subtype: undefined,
            default: '',
            placeholder: '',
            help_text: '',
            optional: true,
            min_length: 0,
            max_length: 0,
            data_source: '',
            options: [],
        });

        it('replaces a field value instead of appending', () => {
            const merged = mergeFileFieldValues(
                {step1_file: 'old-id'},
                {step1_file: 'new-id'},
                [fileEl('step1_file')],
            );
            expect(merged).toEqual({step1_file: 'new-id'});
        });

        it('clears a field when the step submits an empty value', () => {
            const merged = mergeFileFieldValues(
                {step1_file: 'old-id'},
                {step1_file: ''},
                [fileEl('step1_file')],
            );
            expect(merged).toEqual({step1_file: ''});
        });

        it('preserves unrelated accumulated fields', () => {
            const merged = mergeFileFieldValues(
                {step1_file: 'a', step2_file: 'b'},
                {step2_file: 'c'},
                [fileEl('step2_file')],
            );
            expect(merged).toEqual({step1_file: 'a', step2_file: 'c'});
        });

        it('ignores FILE elements whose names match inherited object keys', () => {
            const submission = Object.create({toString: 'inherited-id'}) as Record<string, string>;
            submission.attachment = 'real-id';

            const merged = mergeFileFieldValues(
                {},
                submission,
                [fileEl('toString'), fileEl('attachment')],
            );

            expect(merged).toEqual({attachment: 'real-id'});
        });
    });

    describe('flattenFileFieldValues', () => {
        it('flattens and deduplicates per-field comma-joined IDs', () => {
            expect(flattenFileFieldValues({
                f1: 'a,b',
                f2: 'b,c',
            })).toEqual(['a', 'b', 'c']);
        });
    });
});
