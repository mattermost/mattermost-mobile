// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {BackHandler} from 'react-native';

import {AppFieldTypes} from '@constants/apps';
import useDidUpdate from '@hooks/did_update';
import {isAppSelectOption} from '@utils/dialog_utils';
import {logDebug} from '@utils/log';
import {secureGetFromRecord} from '@utils/types';

// Rows of a grid are collapsibles nested inside the grid container, so finding
// the open one means walking the tree rather than scanning the top level.
export function findCollapsible(fields: AppField[] | undefined, name: string): AppField | undefined {
    for (const field of fields || []) {
        if (field.type !== AppFieldTypes.COLLAPSIBLE) {
            continue;
        }
        if (field.name === name) {
            return field;
        }
        const found = findCollapsible(field.collapsible_config?.fields, name);
        if (found) {
            return found;
        }
    }
    return undefined;
}

// Marks a key as a positional path rather than a row name. Names and paths live
// in separate namespaces so a row that happens to be named like a path (e.g.
// "0/0") can never be mistaken for a nameless row's identity, and resolution
// never has to guess which kind a bare key is. The prefix carries characters a
// server-assigned element name does not use.
const POSITIONAL_KEY_PREFIX = '::pos::';

// Fields that hold no value to title or summarize a row by: an action runs
// from the row view, and a markdown field is static text.
export const VALUELESS_FIELD_TYPES = new Set<string>([AppFieldTypes.ACTION_BUTTON, AppFieldTypes.MARKDOWN]);

export function isPositionalRowKey(key: string): boolean {
    return key.startsWith(POSITIONAL_KEY_PREFIX);
}

/**
 * A row's stable identity. Normally its own name — the way the server keys a
 * row across refreshes. DialogElement.name is optional, though, so a malformed
 * grid can hand us a nameless row; rather than drop it (its required cells would
 * then fail submission with nothing on screen to fix), fall back to a namespaced
 * tree path from the form root. gridPath is the grid container's own path and
 * rawIndex the row's index among the container's fields, so the result is unique
 * even across several unnamed grids — unlike the row's name, which may be blank.
 */
export function gridRowKey(gridPath: string, row: AppField, rawIndex: number): string {
    return row.name || `${POSITIONAL_KEY_PREFIX}${gridPath}/${rawIndex}`;
}

/**
 * Walks a '/'-separated index path (the childPath convention from
 * apps_form_component) into the unfiltered field tree. Each step indexes the
 * current level's fields; the next level is that field's collapsible children.
 */
function findFieldByPath(fields: AppField[] | undefined, path: string): AppField | undefined {
    let current = fields;
    let found: AppField | undefined;
    for (const part of path.split('/')) {
        found = current?.[Number(part)];
        if (!found) {
            return undefined;
        }
        current = found.collapsible_config?.fields;
    }
    return found;
}

/**
 * Resolves an open row from the key gridRowKey produced. The namespace decides
 * how: a positional key is walked as a tree path (and resolves unnamed rows even
 * inside unnamed grids); anything else is a name, found anywhere in the tree. A
 * name is never resolved as a path or vice versa, so the two cannot collide.
 *
 * A name lookup returns the first match in a depth-first walk, so this assumes
 * the server keys rows uniquely by name (two rows sharing a name would both
 * resolve to the first). Unnamed rows avoid this by construction via the
 * positional path.
 */
export function findGridRow(fields: AppField[] | undefined, key: string): AppField | undefined {
    if (isPositionalRowKey(key)) {
        return findFieldByPath(fields, key.slice(POSITIONAL_KEY_PREFIX.length));
    }
    return findCollapsible(fields, key);
}

// The '/'-separated index path of `target` (matched by reference) from the
// form root, the inverse of findFieldByPath.
export function findFieldPath(fields: AppField[] | undefined, target: AppField, parentPath = ''): string | undefined {
    for (const [index, field] of (fields || []).entries()) {
        const path = parentPath ? `${parentPath}/${index}` : `${index}`;
        if (field === target) {
            return path;
        }
        const found = findFieldPath(field.collapsible_config?.fields, target, path);
        if (found) {
            return found;
        }
    }
    return undefined;
}

// The collapsible that directly holds `child`, matched by reference.
export function findParentCollapsible(fields: AppField[] | undefined, child: AppField): AppField | undefined {
    for (const field of fields || []) {
        if (field.type !== AppFieldTypes.COLLAPSIBLE) {
            continue;
        }
        if (field.collapsible_config?.fields?.includes(child)) {
            return field;
        }
        const found = findParentCollapsible(field.collapsible_config?.fields, child);
        if (found) {
            return found;
        }
    }
    return undefined;
}

/**
 * Owns which grid row (if any) is open on its own single-row screen.
 *
 * The open row is held by key rather than as the field itself, so a refresh
 * that rebuilds the form from the server does not leave a stale copy of the
 * row on screen.
 *
 * While `locked` no row can be opened or left: switching between the list and
 * a row unmounts file fields, which cancel their uploads.
 */
export default function useGridRow(fields: AppField[] | undefined, submitButtons: string | undefined, values: AppFormValues, locked = false) {
    const [openRowName, setOpenRowName] = useState<string | undefined>(undefined);

    // The field tree the open row was resolved against. A positional key only
    // identifies a row by position, so if the tree is later replaced (a server
    // refresh) that key may point at a different row; comparing against this
    // reference lets us drop the selection before it ever resolves to the wrong
    // one, rather than catching it a frame late in the effect below.
    const openFieldsRef = useRef(fields);

    const openRow = useMemo(() => {
        if (!openRowName) {
            return undefined;
        }
        if (isPositionalRowKey(openRowName) && fields !== openFieldsRef.current) {
            return undefined;
        }
        return findGridRow(fields, openRowName);
    }, [fields, openRowName]);

    // Rows take their actions heading from the grid that holds them.
    const openRowActionsLabel = useMemo(
        () => (openRow ? findParentCollapsible(fields, openRow)?.collapsible_config?.actions_label : undefined),
        [fields, openRow],
    );

    // Open a row, remembering the field tree it was resolved against.
    const openRowByKey = useCallback((key: string) => {
        if (locked) {
            logDebug('useGridRow: rows stay closed while an upload is pending');
            return;
        }
        openFieldsRef.current = fields;
        setOpenRowName(key);
    }, [fields, locked]);

    const closeRow = useCallback(() => {
        if (locked) {
            logDebug('useGridRow: row stays open while an upload is pending');
            return;
        }
        setOpenRowName(undefined);
    }, [locked]);

    // Null a stale positional selection once the fields are replaced. The memo
    // above already hides it this render; this clears the lingering state. A
    // named selection is safe — its name resolves to the same row wherever it
    // moved to.
    useDidUpdate(() => {
        if (openRowName && isPositionalRowKey(openRowName) && fields !== openFieldsRef.current) {
            setOpenRowName(undefined);
        }
    }, [fields]);

    /**
     * The row's first field that holds a value is its name, the way the grid's
     * first column is the row's identity; an action or markdown has none. It
     * tracks the value as it is typed, because a label the server baked in
     * goes stale on the first keystroke and leaves no way to tell two new rows
     * apart. The dialog's own label is the fallback while that field is empty.
     */
    const rowTitle = useCallback((row: AppField): string => {
        const firstCell = (row.collapsible_config?.fields || []).find((f) => f.name && f.name !== submitButtons && !VALUELESS_FIELD_TYPES.has(f.type || ''));

        // Never surface a password as the row's title: it would show as plain
        // text above the secure input on the row's own screen. Fall back to the
        // row label or name instead.
        if (firstCell?.subtype === 'password') {
            return row.label || row.name || '';
        }
        const value = firstCell?.name ? secureGetFromRecord(values, firstCell.name) : undefined;
        const text = isAppSelectOption(value) ? value.label : value;
        const typed = typeof text === 'string' ? text.trim() : '';
        return typed || row.label || row.name || '';
    }, [submitButtons, values]);

    // A row's screen is a step inside the dialog, so the hardware back button
    // should leave it rather than dismiss the whole dialog.
    useEffect(() => {
        if (!openRow) {
            return undefined;
        }
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            closeRow();
            return true;
        });
        return () => subscription.remove();
    }, [openRow, closeRow]);

    return {openRow, openRowActionsLabel, setOpenRowName: openRowByKey, closeRow, rowTitle};
}
