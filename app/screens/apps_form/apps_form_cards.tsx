// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useDatabase} from '@nozbe/watermelondb/react';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {Pressable, Text, View} from 'react-native';
import {of as of$} from 'rxjs';
import {switchMap} from 'rxjs/operators';

import CompassIcon from '@components/compass_icon';
import {AppFieldTypes} from '@constants/apps';
import {useTheme} from '@context/theme';
import {observeCurrentUser} from '@queries/servers/user';
import {getDateValue} from '@utils/date_utils';
import {getDialogStyleColor} from '@utils/dialog_style';
import {isAppSelectOption} from '@utils/dialog_utils';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {secureGetFromRecord} from '@utils/types';
import {typography} from '@utils/typography';
import {getTimezone} from '@utils/user';

import {gridRowKey, VALUELESS_FIELD_TYPES} from './use_grid_row';

const messages = defineMessages({
    openRow: {id: 'interactive_dialog.grid.open_named_row', defaultMessage: 'Open {title}'},
    notSet: {id: 'interactive_dialog.card.not_set', defaultMessage: 'Not set'},
    noBadge: {id: 'interactive_dialog.card.no_badge', defaultMessage: 'No {label}'},
    fileCount: {id: 'interactive_dialog.grid.file_count', defaultMessage: '{count, plural, one {# file} other {# files}}'},
    selectedCount: {id: 'interactive_dialog.grid.selected_count', defaultMessage: '{count} selected'},
    errorCount: {id: 'interactive_dialog.card.error_count', defaultMessage: '{count, plural, one {# field needs attention} other {# fields need attention}}'},
});

const MASKED_VALUE = '••••••';

// The mockup's summary: two label/value pairs under the title.
const SUMMARY_FIELD_COUNT = 2;

const BADGE_TYPES = new Set<string>([AppFieldTypes.STATIC_SELECT, AppFieldTypes.DYNAMIC_SELECT, AppFieldTypes.RADIO]);

type Props = {

    // The container field, whose collapsible_config.fields are the rows.
    field: AppField;

    // The grid container's own tree path from the form root, used to key a
    // nameless row; see gridRowKey.
    gridPath: string;

    // Renders a field in full. Used for anything among the container's
    // children that is not a row.
    renderField: (field: AppField) => React.ReactNode;
    rowTitle: (row: AppField) => string;
    values: AppFormValues;
    errors: {[name: string]: string};

    // Names excluded from the cards (the form's submit buttons field).
    excludeName?: string;
    onOpenRow: (rowKey: string) => void;

    // Set while an upload is pending; opening a row would cancel it.
    disabled?: boolean;
};

const getStyleFromTheme = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        gap: 12,
        marginHorizontal: 15,
        marginTop: 10,
    },
    card: {
        alignItems: 'center',
        backgroundColor: theme.centerChannelBg,
        borderColor: changeOpacity(theme.centerChannelColor, 0.16),
        borderRadius: 8,
        borderWidth: 1,
        flexDirection: 'row',
        gap: 8,
        padding: 16,
    },
    cardPressed: {
        backgroundColor: changeOpacity(theme.buttonBg, 0.08),
    },
    cardDisabled: {
        opacity: 0.64,
    },
    cardInvalid: {
        borderColor: theme.errorTextColor,
    },
    content: {
        flex: 1,
        gap: 12,
    },
    header: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 8,
    },
    title: {
        color: theme.centerChannelColor,
        flexShrink: 1,
        ...typography('Heading', 200),
    },
    badge: {
        backgroundColor: changeOpacity(theme.buttonBg, 0.08),
        borderRadius: 4,
        flexShrink: 0,

        // The title gives way first, but a long status can't push it off the line.
        maxWidth: '50%',
        paddingHorizontal: 8,
        paddingVertical: 2,
    },
    badgeEmpty: {
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.08),
    },
    badgeText: {
        color: theme.buttonBg,
        ...typography('Body', 75, 'SemiBold'),
    },
    badgeTextEmpty: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
    },
    pairs: {
        flexDirection: 'row',
        gap: 12,
    },
    pair: {
        flex: 1,
    },
    pairLabel: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
        ...typography('Body', 75),
    },
    pairValue: {
        color: theme.centerChannelColor,
        ...typography('Body', 100, 'SemiBold'),
    },
    pairValueEmpty: {
        color: changeOpacity(theme.centerChannelColor, 0.48),
    },
    error: {
        color: theme.errorTextColor,
        ...typography('Body', 75),
    },
    chevron: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
    },
}));

// Account timezone for date summaries. Same fallback the row view uses, so a
// card and the opened row show the same instant. Starts empty and fills in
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

/**
 * A field's value as one line of text. A select carries its label on the
 * chosen option, a multiselect a list of them, a date an ISO string nobody
 * wants to read; a password is never shown. File and matrix counts are worded
 * by the caller, which has the intl object.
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
        // the row view. Falling through to the device zone can be a day off.
        const timezone = field.datetime_config?.location_timezone || userTimezone;
        const moment = getDateValue(value, timezone, field.type === AppFieldTypes.DATETIME);
        return moment ? moment.format(field.type === AppFieldTypes.DATETIME ? 'lll' : 'll') : String(value);
    }
    if (Array.isArray(value)) {
        return value.map((entry) => (isAppSelectOption(entry) ? entry.label : optionLabel(field, entry))).filter(Boolean).join(', ');
    }
    if (isAppSelectOption(value)) {
        return value.label || '';
    }
    return optionLabel(field, value);
}

// A select may carry a primitive value (e.g. a server default) rather than a
// resolved option; show the matching option's label where there is one.
function optionLabel(field: AppField | undefined, value: unknown): string {
    const option = field?.options?.find((o) => o.value === value);
    return option?.label || String(value);
}

/**
 * The style of a single select's or radio's chosen option. A chosen option
 * rarely carries its style (a pick from the selector keeps only its label and
 * value), so it is looked up among the field's options by value.
 */
export function selectedOptionStyle(field: AppField, value: AppFormValue | undefined): string | undefined {
    if (!BADGE_TYPES.has(field.type || '') || Array.isArray(value)) {
        return undefined;
    }
    const selected = isAppSelectOption(value) ? value.value : value;
    if (selected === undefined || selected === null || selected === '') {
        return undefined;
    }
    if (isAppSelectOption(value) && value.style) {
        return value.style;
    }
    return field.options?.find((o) => o.value === selected)?.style;
}

const isRow = (child: AppField) => child.type === AppFieldTypes.COLLAPSIBLE;

const rowFields = (row: AppField, excludeName?: string): AppField[] =>
    (row.collapsible_config?.fields || []).filter((f) => f.name && f.name !== excludeName);

const countErrors = (fields: AppField[], errors: {[name: string]: string}): number => fields.reduce((count, f) => {
    if (f.type === AppFieldTypes.COLLAPSIBLE) {
        return count + countErrors(f.collapsible_config?.fields || [], errors);
    }
    return count + (f.name && secureGetFromRecord(errors, f.name) ? 1 : 0);
}, 0);

/**
 * Lays a grid container's rows out as cards, one per row: the row's first
 * field as its title, its first select as a badge, and the next fields as a
 * short summary. A card opens the row in its own view, which is where every
 * field is edited.
 *
 * A container with no row children falls back to rendering its children
 * plainly, so a malformed form still shows its fields.
 */
const AppsFormCards = ({field, gridPath, renderField, rowTitle, values, errors, excludeName, onOpenRow, disabled = false}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const style = getStyleFromTheme(theme);
    const userTimezone = useAccountTimezone();

    // A row keeps its place even without a name: its fields are addressed by
    // their own names, so a nameless row is still opened by its tree path. A
    // stray leaf has nothing but its name to address it, so an unnamed one is
    // dropped.
    const rows: Array<{row: AppField; key: string}> = [];
    const strays: AppField[] = [];
    (field.collapsible_config?.fields || []).forEach((child, rawIndex) => {
        if (excludeName && child.name === excludeName) {
            return;
        }
        if (isRow(child)) {
            rows.push({row: child, key: gridRowKey(gridPath, child, rawIndex)});
        } else if (child.name) {
            strays.push(child);
        }
    });

    if (!rows.length) {
        return <>{strays.map((child) => renderField(child))}</>;
    }

    const summarize = (cell: AppField): string => {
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
                return summarize(child);
            }).filter(Boolean).join(', ');
        }
        return displayCellValue(cell, value, userTimezone);
    };

    const cards = rows.map(({row, key}) => {
        const fields = rowFields(row, excludeName);
        const [titleField, ...rest] = fields.filter((f) => !VALUELESS_FIELD_TYPES.has(f.type || ''));
        const badgeField = rest.find((f) => BADGE_TYPES.has(f.type || ''));
        const summaryFields = rest.filter((f) => f !== badgeField).slice(0, SUMMARY_FIELD_COUNT);
        const badgeLabel = badgeField?.label || badgeField?.name || '';
        const badgeValue = badgeField ? summarize(badgeField) : '';
        const styleColor = (f: AppField) => getDialogStyleColor(selectedOptionStyle(f, f.name ? secureGetFromRecord(values, f.name) : undefined), theme);

        return (
            <RowCard
                key={key}
                rowKey={key}
                title={titleField ? rowTitle(row) : row.label || row.name || ''}
                badge={badgeField ? badgeValue || intl.formatMessage(messages.noBadge, {label: badgeLabel.toLocaleLowerCase(intl.locale)}) : undefined}
                badgeEmpty={!badgeValue}
                badgeColor={badgeField && badgeValue ? styleColor(badgeField) : undefined}
                pairs={summaryFields.map((f) => ({name: f.name || '', label: f.label || f.name || '', value: summarize(f), color: styleColor(f)}))}
                errorCount={countErrors((row.collapsible_config?.fields || []).filter((f) => !excludeName || f.name !== excludeName), errors)}
                onOpenRow={onOpenRow}
                disabled={disabled}
            />
        );
    });

    return (
        <>
            <View
                style={style.container}
                testID={`apps_form_cards.${field.name}`}
            >
                {cards}
            </View>
            {strays.map((child) => renderField(child))}
        </>
    );
};

type RowCardProps = {
    rowKey: string;
    title: string;

    // The badge's text, or undefined when the row has no select to show.
    badge?: string;
    badgeEmpty: boolean;

    // The badge's colour from its chosen option's style; the default tint when unset.
    badgeColor?: string;
    pairs: Array<{name: string; label: string; value: string; color?: string}>;
    errorCount: number;
    onOpenRow: (rowKey: string) => void;
    disabled: boolean;
};

const RowCard = ({rowKey, title, badge, badgeEmpty, badgeColor, pairs, errorCount, onOpenRow, disabled}: RowCardProps) => {
    const intl = useIntl();
    const theme = useTheme();
    const style = getStyleFromTheme(theme);
    const onPress = useCallback(() => onOpenRow(rowKey), [onOpenRow, rowKey]);
    const notSet = intl.formatMessage(messages.notSet);
    const errorText = errorCount > 0 ? intl.formatMessage(messages.errorCount, {count: errorCount}) : '';
    const badgeStyle = useMemo(() => (badgeColor ? {backgroundColor: changeOpacity(badgeColor, 0.12)} : undefined), [badgeColor]);
    const badgeTextStyle = useMemo(() => (badgeColor ? {color: badgeColor} : undefined), [badgeColor]);

    // A screen reader hears the card as one button, so its label carries
    // everything the card shows.
    const accessibilityLabel = [
        intl.formatMessage(messages.openRow, {title}),
        badge,
        ...pairs.map(({label, value}) => `${label}: ${value || notSet}`),
        errorText,
    ].filter(Boolean).join(', ');

    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole='button'
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{disabled}}
            style={({pressed}) => [style.card, errorCount > 0 && style.cardInvalid, pressed && style.cardPressed, disabled && style.cardDisabled]}
            testID={`apps_form_cards.row.${rowKey}`}
        >
            <View style={style.content}>
                <View style={style.header}>
                    <Text
                        style={style.title}
                        numberOfLines={1}
                    >
                        {title}
                    </Text>
                    {badge !== undefined && (
                        <View
                            style={[style.badge, badgeEmpty && style.badgeEmpty, badgeStyle]}
                            testID={`apps_form_cards.row.${rowKey}.badge`}
                        >
                            <Text
                                style={[style.badgeText, badgeEmpty && style.badgeTextEmpty, badgeTextStyle]}
                                numberOfLines={1}
                            >
                                {badge}
                            </Text>
                        </View>
                    )}
                </View>
                {pairs.length > 0 && (
                    <View style={style.pairs}>
                        {pairs.map(({name, label, value, color}) => (
                            <View
                                key={name}
                                style={style.pair}
                                testID={`apps_form_cards.row.${rowKey}.${name}`}
                            >
                                <Text
                                    style={style.pairLabel}
                                    numberOfLines={1}
                                >
                                    {label}
                                </Text>
                                <Text
                                    style={[style.pairValue, !value && style.pairValueEmpty, Boolean(value && color) && {color}]}
                                    numberOfLines={1}
                                >
                                    {value || notSet}
                                </Text>
                            </View>
                        ))}
                    </View>
                )}
                {errorCount > 0 && (
                    <Text
                        style={style.error}
                        testID={`apps_form_cards.row.${rowKey}.error`}
                    >
                        {errorText}
                    </Text>
                )}
            </View>
            <CompassIcon
                name='chevron-right'
                size={24}
                style={style.chevron}
            />
        </Pressable>
    );
};

export default AppsFormCards;
