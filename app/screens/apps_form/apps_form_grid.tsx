// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useDatabase} from '@nozbe/watermelondb/react';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Pressable, type PressableStateCallbackType, ScrollView, Text, View} from 'react-native';
import {of as of$} from 'rxjs';
import {switchMap} from 'rxjs/operators';

import {executeDialogAction} from '@actions/remote/integrations';
import CompassIcon from '@components/compass_icon';
import SlideUpPanelItem, {ITEM_HEIGHT} from '@components/slide_up_panel_item';
import {AppFieldTypes} from '@constants/apps';
import {SNACK_BAR_TYPE} from '@constants/snack_bar';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import useDidMount from '@hooks/did_mount';
import useDidUpdate from '@hooks/did_update';
import {observeCurrentUser} from '@queries/servers/user';
import {bottomSheet, dismissBottomSheet} from '@screens/navigation';
import {getDateValue} from '@utils/date_utils';
import {isAppSelectOption} from '@utils/dialog_utils';
import {bottomSheetSnapPoint} from '@utils/helpers';
import {showSnackBar} from '@utils/snack_bar';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {secureGetFromRecord} from '@utils/types';
import {typography} from '@utils/typography';
import {getTimezone} from '@utils/user';

import AppsFormCellEditor from './apps_form_cell_editor';
import {gridRowKey} from './use_grid_row';

const messages = defineMessages({
    openRow: {id: 'interactive_dialog.grid.open_named_row', defaultMessage: 'Open {title}'},
    editCell: {id: 'interactive_dialog.grid.edit_cell', defaultMessage: 'Edit'},
    fileCount: {id: 'interactive_dialog.grid.file_count', defaultMessage: '{count, plural, one {# file} other {# files}}'},
    selectedCount: {id: 'interactive_dialog.grid.selected_count', defaultMessage: '{count} selected'},
    actions: {id: 'interactive_dialog.grid.actions', defaultMessage: 'Actions'},
    actionsFor: {id: 'interactive_dialog.grid.actions_for', defaultMessage: 'Actions for {title}'},
});

type Props = {

    // The container field, whose collapsible_config.fields are the rows.
    field: AppField;

    // The grid container's own tree path from the form root (the childPath
    // convention). Used to give a nameless row a unique, resolvable identity;
    // see gridRowKey.
    gridPath: string;

    // Renders one leaf field as a live input, already stripped of its label,
    // help text and error: the column header carries the name, a paragraph of
    // guidance under every cell would dwarf the table, and the grid draws the
    // error itself because it has to know the row's height before it lays out
    // either pane. The label survives as the cell's accessibilityLabel, the
    // way the webapp keeps a visually hidden label in the DOM.
    renderCell: (field: AppField) => React.ReactNode;

    // Renders a field in full — label, help text and its own error. Used for
    // fields outside the table (a stray leaf, a container with no rows) and
    // in the sheet that edits a cell too tall for a row.
    renderField: (field: AppField) => React.ReactNode;

    // Read here because the table sizes a row around its error strip, and a
    // tall cell shows its value in the row and edits it in a sheet.
    values: AppFormValues;
    errors: {[name: string]: string};

    // Names excluded from the grid (the form's submit buttons field).
    excludeName?: string;

    // Opens a row in its own single-row view (from the expand column).
    onOpenRow?: (rowKey: string) => void;
};

// Account timezone for date summaries. Same fallback the row editor uses, so a
// cell and the opened row show the same instant. Starts empty and fills in
// once the current user is read; an empty zone falls through to the device.
function useAccountTimezone(): string {
    const database = useDatabase();
    const [userTimezone, setUserTimezone] = useState('');

    useEffect(() => {
        const subscription = observeCurrentUser(database).pipe(
            switchMap((user) => of$(getTimezone(user?.timezone))),
        ).subscribe(setUserTimezone);
        return () => subscription.unsubscribe();
    }, [database]);

    return userTimezone;
}

// A column is wide enough for a short value — an order number, a weight, a
// status — without making the table scroll further than it has to. The first
// column is narrower because it is always on screen and so is the one paying
// for the others' width.
const COLUMN_WIDTH = 150;
const STICKY_COLUMN_WIDTH = 108;

// The open-row chevron trails the first cell. It is narrow so the frozen side
// leaves most of a phone's width to the scrolling columns; the whole cell
// height is still the tap target.
const EXPAND_COLUMN_WIDTH = 32;

// The Actions column when its rows' actions sit behind a menu: just the
// menu button.
const ACTIONS_MENU_WIDTH = 56;

// Room for a two-line heading, so a label like "Weight (kg)" wraps rather
// than being cut off.
const HEADER_HEIGHT = 38;

// Long enough for the modal's slide-in to finish, or the flash is missed.
const FLASH_DELAY_MS = 500;

// Tall enough for the 40pt input every settings component renders, plus a
// little room around it. The cell centres whatever it holds, so a select —
// which carries its own 10pt top margin — lines up with a text input beside it
// without the grid having to know the difference.
const CELL_HEIGHT = 46;

const MASKED_VALUE = '••••••';

// Field types whose control fits a single-line cell. Everything else — a
// radio's stacked options, a date picker, a file control, a nested section, a
// multi-line textarea — is too tall for the row, so the cell shows its value
// and a tap edits it in a sheet over the table.
const INLINE_CELL_TYPES = new Set<AppFieldType>([
    AppFieldTypes.TEXT,
    AppFieldTypes.STATIC_SELECT,
    AppFieldTypes.DYNAMIC_SELECT,
    AppFieldTypes.USER,
    AppFieldTypes.CHANNEL,
    AppFieldTypes.BOOL,
    AppFieldTypes.ACTION_BUTTON,
    AppFieldTypes.MARKDOWN,
]);

const BOXED_CELL_TYPES = new Set<AppFieldType>([
    AppFieldTypes.TEXT,
    AppFieldTypes.STATIC_SELECT,
    AppFieldTypes.DYNAMIC_SELECT,
    AppFieldTypes.USER,
    AppFieldTypes.CHANNEL,
]);

const rendersInlineInCell = (field: AppField): boolean =>
    Boolean(field.type && INLINE_CELL_TYPES.has(field.type)) && field.subtype !== 'textarea';

// Reserved only on a row that actually has an error. Both panes derive it from
// the same errors object, which
// is what keeps the sticky column lined up with the scrolling one without
// measuring anything. See rowHeights below.
//
// It is reserved on every cell of such a row, not only the one at fault, and
// the error itself is positioned into that reserved strip rather than laid out
// in it. Otherwise the offending cell would stack input-above-error and centre
// the pair, while its neighbours centred an input alone, and the row's inputs
// would sit at two different heights.
const ERROR_HEIGHT = 34;

const getStyleFromTheme = makeStyleSheetFromTheme((theme: Theme) => {
    return {
        container: {
            marginTop: 10,
        },

        // The table draws its own outer rule; the form's fields carry 15pt
        // side margins, so it lines up with them.
        table: {
            borderColor: changeOpacity(theme.centerChannelColor, 0.12),
            borderWidth: 1,
            borderRadius: 4,
            flexDirection: 'row',
            marginHorizontal: 15,
            overflow: 'hidden',
        },

        // Without a flex basis the ScrollView lays itself out at its content's
        // full width, overflows the table and is simply clipped — there is
        // nothing left over for it to scroll. flexShrink lets it give way to
        // the sticky column and take what is left, which is what makes the
        // remaining columns reachable.
        scroll: {
            flexShrink: 1,
        },
        stickyColumn: {
            backgroundColor: theme.centerChannelBg,

            // The frozen/scroll seam is drawn by the sticky cells' own right
            // divider (see cell/headerCell), so the column itself draws none —
            // otherwise the two would stack into a double line.
        },
        row: {
            flexDirection: 'row',
        },
        headerRow: {
            flexDirection: 'row',
        },
        headerCell: {
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.04),
            borderBottomColor: changeOpacity(theme.centerChannelColor, 0.12),
            borderBottomWidth: 1,
            borderRightColor: changeOpacity(theme.centerChannelColor, 0.12),
            borderRightWidth: 1,
            justifyContent: 'center',
            paddingHorizontal: 8,
        },
        headerText: {
            color: changeOpacity(theme.centerChannelColor, 0.75),
            ...typography('Heading', 25),
        },

        // The cell is filled, not transparent: an unfilled cell lets the
        // screen behind show through in the gap between one row's input and
        // the next, and a strip of page background between two rows reads as
        // an empty row rather than as the space inside one.
        //
        // It draws no rule of its own either. Every settings component already
        // outlines its own input, so a cell border too would put three lines
        // between one row and the next — the input's underside, the cell's,
        // and the next input's top. The inputs' own edges are the table's
        // rules, which is why the cell is only a few points taller than one.
        cell: {
            backgroundColor: theme.centerChannelBg,
            justifyContent: 'center',

            // A vertical divider separates one column from the next. (Still no
            // horizontal rule: the inputs supply their own, and a cell border
            // too would stack three lines between one row and the next.)
            borderRightColor: changeOpacity(theme.centerChannelColor, 0.12),
            borderRightWidth: 1,

            // A select sizes itself to 100% of the cell and then adds its own
            // right margin, so it ends up a few points wider than the column.
            // Clipping here keeps it from drawing over the cell beside it;
            // without this the overhang lands on the next column's input and
            // its text reads as garbage.
            overflow: 'hidden',
        },

        cellInput: {
            width: '100%',
        },

        // Text inputs and selects render without a border in a cell, so box
        // them like the summary cells to read as tappable. Switches already
        // carry their own affordance.
        //
        // No width here. A 100% width plus these horizontal margins is wider
        // than the cell, and the cell clips the border.
        cellTextInput: {
            marginVertical: 3,
            marginHorizontal: 6,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: changeOpacity(theme.centerChannelColor, 0.16),
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.03),
            overflow: 'hidden',
            justifyContent: 'center',
        },

        // A tall control's cell: its value on one line in the same box as a
        // text input, with a chevron, so it reads as tappable. A tap opens the
        // control in a sheet.
        summaryBox: {
            alignItems: 'center',
            flexDirection: 'row',
            gap: 4,
            minHeight: 40,
            paddingLeft: 10,
            paddingRight: 6,
        },
        summaryBoxPressed: {
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.08),
        },
        summaryText: {
            color: theme.centerChannelColor,
            flex: 1,
            ...typography('Body', 100),
        },
        summaryEmpty: {
            color: changeOpacity(theme.centerChannelColor, 0.48),
        },
        summaryInvalid: {
            color: theme.errorTextColor,
        },
        summaryIcon: {
            color: changeOpacity(theme.centerChannelColor, 0.48),
        },

        // A disclosure chevron, the familiar "this row opens" mark. The first
        // cell draws no divider before it, so the two read as one cell.
        expandCell: {
            alignItems: 'center',
            justifyContent: 'center',
        },
        expandCellPressed: {
            backgroundColor: changeOpacity(theme.buttonBg, 0.08),
        },
        joinedToExpand: {
            borderRightWidth: 0,
        },
        actionsCell: {
            alignItems: 'center',
        },
        expandIcon: {
            color: theme.buttonBg,
        },
        actionDisabled: {
            color: changeOpacity(theme.centerChannelColor, 0.32),
        },
        cellError: {
            bottom: 4,
            color: theme.errorTextColor,
            left: 6,
            position: 'absolute',
            right: 6,
            ...typography('Body', 25),
        },

        // The bar marks a row whose error may be in a column that is scrolled
        // out of sight. It is on the sticky cell because that is the part of
        // the row that is always visible.
        errorMark: {
            borderLeftColor: theme.errorTextColor,
            borderLeftWidth: 3,
        },
    };
});

// A row is a child collapsible; its own children are the cells. Anything else
// among the container's children is a leaf and cannot be a row, so it is
// rendered underneath the table rather than silently dropped.
const isRow = (child: AppField) => child.type === AppFieldTypes.COLLAPSIBLE;

const isAction = (field: AppField) => field.type === AppFieldTypes.ACTION_BUTTON;

// Matches when AppsFormActionButton disables its button.
const isActionEnabled = (action: AppField) => !action.readonly && Boolean(action.action_button_url);

const cellFields = (row: AppField, excludeName?: string): AppField[] =>
    (row.collapsible_config?.fields || []).filter((f) => f.name && f.name !== excludeName);

/**
 * The one line a tall cell shows. A select carries its label on the chosen
 * option, a multiselect a list of them, a date an ISO string nobody wants to
 * read across a table; a password is never shown. File and matrix counts are
 * worded by the grid, which has the intl object.
 */
export function displayCellValue(field: AppField | undefined, value: AppFormValue | undefined, userTimezone?: string): string {
    if (value === undefined || value === null || value === false || value === '') {
        return '';
    }
    if (field?.subtype === 'password') {
        return MASKED_VALUE;
    }
    if (field?.type === AppFieldTypes.DATE || field?.type === AppFieldTypes.DATETIME) {
        // A field timezone wins. Otherwise use the account timezone, matching
        // the row editor. Falling through to the device zone can be a day off.
        const timezone = field.datetime_config?.location_timezone || userTimezone;
        const moment = getDateValue(value, timezone, field.type === AppFieldTypes.DATETIME);
        return moment ? moment.format(field.type === AppFieldTypes.DATETIME ? 'lll' : 'll') : String(value);
    }
    if (Array.isArray(value)) {
        return value.map((entry) => (isAppSelectOption(entry) ? entry.label : String(entry))).filter(Boolean).join(', ');
    }
    if (isAppSelectOption(value)) {
        return value.label || '';
    }

    // A select may carry a primitive value (e.g. a server default) rather than a
    // resolved option; show the matching option's label where there is one.
    if (field?.options?.length) {
        const option = field.options.find((o) => o.value === value);
        if (option) {
            return option.label || String(value);
        }
    }
    return String(value);
}

/**
 * Lays a collapsible's child sections out as a real table: one row per child
 * section, one column per cell, column headers from the cells' own labels.
 *
 * This mirrors the webapp's AppsFormGrid, including the parts that matter when
 * a form is malformed — the table is as wide as the widest row, a short row is
 * padded on the right so its cells never slide under the wrong column, and a
 * container with no row children falls back to rendering its children plainly.
 *
 * The first column is sticky by being a separate pane outside the horizontal
 * ScrollView rather than a CSS-sticky cell. The two panes stay aligned because
 * both size row N from the same rowHeights array, so neither has to measure
 * the other.
 *
 * Every cell is editable. A control that fits one line edits in place; a
 * taller one shows its value and edits in a sheet over the table, so rows stay
 * one line tall and several fit on a phone. The expand column opens a whole
 * row on its own screen.
 */
const AppsFormGrid = ({field, gridPath, renderCell, renderField, values, errors, excludeName, onOpenRow}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const style = getStyleFromTheme(theme);
    const userTimezone = useAccountTimezone();
    const serverUrl = useServerUrl();
    const [editing, setEditing] = useState<{name: string; title: string}>();
    const closeEditor = useCallback(() => setEditing(undefined), []);

    // The table usually extends past the screen. Flash the scrollbar once so
    // the columns out of sight are discoverable.
    const scrollRef = useRef<ScrollView>(null);
    useDidMount(() => {
        const timer = setTimeout(() => scrollRef.current?.flashScrollIndicators(), FLASH_DELAY_MS);
        return () => clearTimeout(timer);
    });

    // A row keeps its place even without a name: its cells are addressed by
    // their own names, and a nameless row still needs to render so a required
    // cell inside it is reachable. A stray leaf, by contrast, has nothing but
    // its name to address it, so an unnamed one is dropped. Raw indices are
    // tracked alongside the rows so a nameless row's key is its true tree path.
    const rows: AppField[] = [];
    const rowRawIndices: number[] = [];
    const strays: AppField[] = [];
    (field.collapsible_config?.fields || []).forEach((child, rawIndex) => {
        if (excludeName && child.name === excludeName) {
            return;
        }
        if (isRow(child)) {
            rows.push(child);
            rowRawIndices.push(rawIndex);
        } else if (child.name) {
            strays.push(child);
        }
    });
    const children = [...rows, ...strays];

    // Each row's stable identity for keys, test ids and navigation. See
    // gridRowKey: a named row uses its name, a nameless one its tree path.
    const rowKeys = rows.map((row, index) => gridRowKey(gridPath, row, rowRawIndices[index]));

    // Action buttons leave the data columns and share one trailing Actions
    // column, so several of them don't each take a full column of width.
    const rowFields = rows.map((row) => cellFields(row, excludeName));
    const rowCells = rowFields.map((fields) => fields.filter((f) => !isAction(f)));
    const rowActions = rowFields.map((fields) => fields.filter(isAction));
    const hasActions = rowActions.some((actions) => actions.length > 0);

    // Looked up on every render so a refresh's new definition (options,
    // readonly) reaches the open sheet. A removed field closes it.
    const editingCell = editing ? rowCells.flat().find((cell) => cell.name === editing.name) : undefined;
    useDidUpdate(() => {
        if (editing && !editingCell) {
            setEditing(undefined);
        }
    }, [Boolean(editingCell)]);

    // One affordance for the whole column: if any row has several actions,
    // every row's actions sit behind the menu, so rows don't look different.
    const actionsInMenu = rowActions.some((actions) => actions.length > 1);
    const actionsWidth = actionsInMenu ? ACTIONS_MENU_WIDTH : COLUMN_WIDTH;

    // Math.max of an empty list is -Infinity; guard it. A grid with no rows, or
    // whose only rows have no cells, has no columns to lay out — rendering the
    // header would read columns[0] off an empty array and crash the form. Fall
    // back to the full field renderer so a misconfigured form still shows its
    // fields (and their errors) rather than blowing up.
    const columnCount = rowCells.length ? Math.max(...rowCells.map((cells) => cells.length)) : 0;

    if (columnCount === 0) {
        return <>{children.map((child) => renderField(child))}</>;
    }

    // A heading comes from the first row that actually has a cell in that
    // position, which is the first row unless that row is short. Keying on the
    // cell name rather than the label keeps two columns that share a label
    // from colliding.
    const columns = Array.from({length: columnCount}, (_, columnIndex) => {
        const source = rowCells.find((cells) => cells[columnIndex])?.[columnIndex];
        return {
            label: source ? (source.label || source.name || '') : '',
            key: source ? source.name : `column-${columnIndex}`,
        };
    });

    const rowHasError = rowFields.map((cells) => cells.some((cell) => cell.name && Boolean(secureGetFromRecord(errors, cell.name))));

    // A row with an error reserves room below its inputs for the message.
    const rowHeights = rowHasError.map((hasError) => CELL_HEIGHT + (hasError ? ERROR_HEIGHT : 0));

    // The row's first cell names it, as in the sticky column.
    const rowTitle = (rowIndex: number) => {
        const first = rowCells[rowIndex][0];
        const fromFirst = first && first.subtype !== 'password' ? summarizeCell(first) : '';
        return fromFirst || rows[rowIndex].label || rows[rowIndex].name || '';
    };

    const summarizeCell = (cell: AppField): string => {
        const value = cell.name ? secureGetFromRecord(values, cell.name) : undefined;
        if (cell.type === AppFieldTypes.FILE) {
            const count = typeof value === 'string' ? value.split(',').filter((id) => id.trim()).length : 0;
            return count ? intl.formatMessage(messages.fileCount, {count}) : '';
        }
        if (cell.type === AppFieldTypes.CHECKBOX_MATRIX) {
            const count = Array.isArray(value) ? value.length : 0;
            return count ? intl.formatMessage(messages.selectedCount, {count}) : '';
        }
        if (cell.type === AppFieldTypes.COLLAPSIBLE) {
            return (cell.collapsible_config?.fields ?? []).map((child): string => {
                if (child.type === AppFieldTypes.BOOL) {
                    const on = child.name ? secureGetFromRecord(values, child.name) === true : false;
                    return on ? child.label || child.name || '' : '';
                }
                return summarizeCell(child);
            }).filter(Boolean).join(', ');
        }
        return displayCellValue(cell, value, userTimezone);
    };

    const renderCellAt = (rowIndex: number, columnIndex: number, width: number) => {
        const cell = rowCells[rowIndex][columnIndex];
        const key = `${rowKeys[rowIndex]}-${columns[columnIndex].key}`;
        const error = cell?.name ? secureGetFromRecord(errors, cell.name) : undefined;
        const isSticky = columnIndex === 0;
        const testID = cell?.name ? `apps_form_grid.cell.${cell.name}` : undefined;

        const errorNode = Boolean(error) && (
            <Text
                style={style.cellError}
                numberOfLines={2}
                testID={`${testID}.error`}
            >
                {error}
            </Text>
        );

        // A control that fits the row edits in place. A taller one shows its
        // value and opens in a sheet; see AppsFormCellEditor.
        if (cell && !rendersInlineInCell(cell)) {
            const text = summarizeCell(cell);
            const label = cell.label || cell.name || '';
            const openEditor = () => setEditing({name: cell.name || '', title: rowTitle(rowIndex)});
            return (
                <View
                    key={key}
                    style={[
                        style.cell,
                        {
                            width,
                            height: rowHeights[rowIndex],
                            paddingBottom: rowHasError[rowIndex] ? ERROR_HEIGHT : 0,
                        },
                        isSticky && style.joinedToExpand,
                        isSticky && rowHasError[rowIndex] && style.errorMark,
                    ]}
                    testID={testID}
                >
                    <Pressable
                        onPress={openEditor}
                        accessibilityRole='button'
                        accessibilityLabel={label}
                        accessibilityValue={{text: text || intl.formatMessage(messages.editCell)}}
                        style={({pressed}: PressableStateCallbackType) => [
                            style.cellTextInput,
                            style.summaryBox,
                            pressed && style.summaryBoxPressed,
                        ]}
                        testID={`${testID}.edit`}
                    >
                        <Text
                            style={[style.summaryText, !text && style.summaryEmpty, Boolean(error) && style.summaryInvalid]}
                            numberOfLines={1}
                        >
                            {text || intl.formatMessage(messages.editCell)}
                        </Text>
                        <CompassIcon
                            name='chevron-down'
                            size={18}
                            style={style.summaryIcon}
                        />
                    </Pressable>
                    {errorNode}
                </View>
            );
        }

        return (
            <View
                key={key}
                style={[
                    style.cell,
                    {
                        width,
                        height: rowHeights[rowIndex],
                        paddingBottom: rowHasError[rowIndex] ? ERROR_HEIGHT : 0,
                    },
                    isSticky && style.joinedToExpand,
                    isSticky && rowHasError[rowIndex] && style.errorMark,
                ]}
                accessibilityLabel={cell?.label}
                testID={testID}
            >
                {Boolean(cell) && (
                    <View style={cell.type && BOXED_CELL_TYPES.has(cell.type) ? style.cellTextInput : style.cellInput}>
                        {renderCell(cell)}
                    </View>
                )}
                {errorNode}
            </View>
        );
    };

    // The open-row control trails the first cell in the frozen pane, so every
    // row's way in stays on screen while the other columns scroll.
    const renderExpandCell = (rowIndex: number) => (
        <Pressable
            key={`expand-${rowKeys[rowIndex]}`}
            onPress={() => onOpenRow?.(rowKeys[rowIndex])}
            accessibilityRole='button'
            accessibilityLabel={intl.formatMessage(messages.openRow, {title: rowTitle(rowIndex) || rowIndex + 1})}
            style={({pressed}: PressableStateCallbackType) => [
                style.cell,
                style.expandCell,
                {width: EXPAND_COLUMN_WIDTH, height: rowHeights[rowIndex], paddingBottom: rowHasError[rowIndex] ? ERROR_HEIGHT : 0},
                pressed && style.expandCellPressed,
            ]}
            testID={`apps_form_grid.row.${rowKeys[rowIndex]}.open`}
        >
            <CompassIcon
                name='chevron-right'
                size={22}
                style={style.expandIcon}
            />
        </Pressable>
    );

    const expandHeaderCell = () => (
        <View style={[style.headerCell, {width: EXPAND_COLUMN_WIDTH, height: HEADER_HEIGHT}]}/>
    );

    // Cells edit in place and the row opens from its own expand column, so a
    // row is just a layout container, not a press target.
    const renderRow = (rowIndex: number, content: React.ReactNode) => (
        <View
            key={rowKeys[rowIndex]}
            style={style.row}
        >
            {content}
        </View>
    );

    const headerCell = (columnIndex: number, width: number) => (
        <View
            key={columns[columnIndex].key}
            style={[style.headerCell, columnIndex === 0 && style.joinedToExpand, {width, height: HEADER_HEIGHT}]}
            testID={`apps_form_grid.header.${columns[columnIndex].key}`}
        >
            <Text
                style={style.headerText}
                numberOfLines={2}
            >
                {columns[columnIndex].label}
            </Text>
        </View>
    );

    const runAction = async (action: AppField) => {
        if (!isActionEnabled(action) || !action.action_button_url) {
            return;
        }
        await dismissBottomSheet();
        const result = await executeDialogAction(serverUrl, action.action_button_url, action.action_button_context);
        if ('error' in result) {
            showSnackBar({barType: SNACK_BAR_TYPE.DIALOG_ACTION_ERROR});
        }
    };

    const openActionsMenu = (actions: AppField[]) => {
        const renderContent = () => (
            <View testID='apps_form_grid.actions_menu'>
                {actions.map((action) => (
                    <SlideUpPanelItem
                        key={action.name}
                        onPress={() => runAction(action)}
                        text={action.modal_label || action.label || action.name || ''}
                        textStyles={isActionEnabled(action) ? undefined : style.actionDisabled}
                        testID={`apps_form_grid.actions_menu.${action.name}`}
                    />
                ))}
            </View>
        );
        bottomSheet(renderContent, [1, bottomSheetSnapPoint(actions.length, ITEM_HEIGHT)]);
    };

    const renderActionsCell = (rowIndex: number) => {
        const actions = rowActions[rowIndex];
        const cellStyle = [
            style.cell,
            style.actionsCell,
            {width: actionsWidth, height: rowHeights[rowIndex], paddingBottom: rowHasError[rowIndex] ? ERROR_HEIGHT : 0},
        ];
        if (actionsInMenu && actions.length) {
            return (
                <Pressable
                    key={`actions-${rowKeys[rowIndex]}`}
                    onPress={() => openActionsMenu(actions)}
                    accessibilityRole='button'
                    accessibilityLabel={intl.formatMessage(messages.actionsFor, {title: rowTitle(rowIndex) || rowIndex + 1})}
                    style={({pressed}: PressableStateCallbackType) => [cellStyle, pressed && style.expandCellPressed]}
                    testID={`apps_form_grid.row.${rowKeys[rowIndex]}.actions`}
                >
                    <CompassIcon
                        name='dots-horizontal'
                        size={22}
                        style={style.expandIcon}
                    />
                </Pressable>
            );
        }
        return (
            <View
                key={`actions-${rowKeys[rowIndex]}`}
                style={cellStyle}
            >
                {Boolean(actions.length) && renderCell(actions[0])}
            </View>
        );
    };

    const actionsHeaderCell = () => (
        <View style={[style.headerCell, {width: actionsWidth, height: HEADER_HEIGHT}]}>
            <Text
                style={style.headerText}
                numberOfLines={1}
            >
                {intl.formatMessage(messages.actions)}
            </Text>
        </View>
    );

    const scrollingColumns = columns.map((_, columnIndex) => columnIndex).slice(1);

    return (
        <View
            style={style.container}
            testID={`apps_form_grid.${field.name}`}
        >
            <View style={style.table}>
                <View
                    style={style.stickyColumn}
                    testID='apps_form_grid.sticky_column'
                >
                    <View style={style.headerRow}>
                        {headerCell(0, STICKY_COLUMN_WIDTH)}
                        {expandHeaderCell()}
                    </View>
                    {rows.map((_, rowIndex) => renderRow(rowIndex, (
                        <>
                            {renderCellAt(rowIndex, 0, STICKY_COLUMN_WIDTH)}
                            {renderExpandCell(rowIndex)}
                        </>
                    )))}
                </View>
                <ScrollView
                    ref={scrollRef}
                    horizontal={true}
                    showsHorizontalScrollIndicator={true}
                    style={style.scroll}

                    // The cells hold inputs and selects; without this a tap
                    // that starts on one is swallowed by the scroll view.
                    keyboardShouldPersistTaps='handled'
                    testID='apps_form_grid.scroll'
                >
                    <View>
                        <View style={style.headerRow}>
                            {scrollingColumns.map((columnIndex) => headerCell(columnIndex, COLUMN_WIDTH))}
                            {hasActions && actionsHeaderCell()}
                        </View>
                        {rows.map((_, rowIndex) => renderRow(
                            rowIndex,
                            <>
                                {scrollingColumns.map((columnIndex) => renderCellAt(rowIndex, columnIndex, COLUMN_WIDTH))}
                                {hasActions && renderActionsCell(rowIndex)}
                            </>,
                        ))}
                    </View>
                </ScrollView>
            </View>
            {strays.map((child) => renderField(child))}
            <AppsFormCellEditor
                field={editingCell}
                title={editing?.title ?? ''}
                renderField={renderField}
                onClose={closeEditor}
            />
        </View>
    );
};

export default AppsFormGrid;
