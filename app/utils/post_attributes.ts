// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {OPTION_BACKED_FIELD_TYPES} from '@constants/channel_attributes';
import {MAX_VISIBLE_POST_ATTRIBUTE_CHIPS, POST_ATTRIBUTE_CHIP_COUNT_THRESHOLD} from '@constants/post_attributes';
import {
    getPropertyFieldLabel,
    isPropertyValueSet,
    resolveChannelAttributes,
    resolvedAttributesSignature,
    type ChannelAttributeField,
    type ChannelAttributeValue,
    type ResolvedChannelAttribute,
} from '@utils/channel_attributes';
import {getContrastingSimpleColor} from '@utils/general';
import {changeOpacity} from '@utils/theme';
import {displayUsername} from '@utils/user';

import type UserModel from '@typings/database/models/servers/user';

export type PostAttributeChipColors = {
    backgroundColor: string;
    color: string;
};

// Option colour names the boards palette and content flagging store. Ported from the
// webapp's utils/property_option_colors.ts, so a chip looks the same on both.
// A Map, so a name like "constructor" doesn't match a member every object inherits.
const PALETTE_COLORS = new Map<string, string>([
    ['default', '#f0f0f1'],
    ['brown', '#f1d9bb'],
    ['orange', '#f8cfb9'],
    ['yellow', '#f4eead'],
    ['green', '#c5e6bb'],
    ['blue', '#aec9f5'],
    ['purple', '#dfcaff'],
    ['pink', '#f9d2e6'],
    ['red', '#f3a4a0'],
]);

// Six digits only: getContrastingSimpleColor reads exactly six.
const HEX_COLOR_PATTERN = /^#?[0-9a-fA-F]{6}$/;

/**
 * The colours of a chip for one option, or undefined to keep the neutral chip. A six-digit
 * hex comes from Classification; a name comes from the boards palette or content flagging.
 * `light_grey` and `light_gray` mean "no colour", and so does any name nothing recognises.
 */
export function getPostAttributeChipColors(color: string | undefined, theme: Theme): PostAttributeChipColors | undefined {
    if (!color) {
        return undefined;
    }

    if (HEX_COLOR_PATTERN.test(color)) {
        const backgroundColor = color.startsWith('#') ? color : `#${color}`;
        return {backgroundColor, color: getContrastingSimpleColor(backgroundColor)};
    }

    // The semantic names follow the theme, as they do on the webapp.
    switch (color) {
        case 'light_blue':
            return {backgroundColor: theme.sidebarTextActiveBorder, color: '#FFF'};
        case 'dark_blue':
            return {backgroundColor: changeOpacity(theme.sidebarTextActiveBorder, 0.92), color: '#FFF'};
        case 'dark_red':
            return {backgroundColor: theme.errorTextColor, color: '#FFF'};
    }

    const backgroundColor = PALETTE_COLORS.get(color);
    return backgroundColor ? {backgroundColor, color: getContrastingSimpleColor(backgroundColor)} : undefined;
}

/**
 * Every post attribute the post has a value for, in display order, or every post attribute
 * with `includeUnset`. Resolves like a channel attribute: options by id, sorted by sort_order
 * then name. A user value keeps its raw user ids in displayValues, for the chip to turn into
 * names.
 */
export function resolvePostAttributes(fields: ChannelAttributeField[], values: ChannelAttributeValue[], includeUnset = false): ResolvedChannelAttribute[] {
    const resolved = resolveChannelAttributes(fields, values);
    return includeUnset ? resolved : resolved.filter((attribute) => isPropertyValueSet(attribute.rawValue));
}

export type PostAttributeChipData = {
    fieldId: string;

    // The attribute's name, for the accessibility label.
    label: string;
    text: string;
    colors?: PostAttributeChipColors;
};

type ChipTextOptions = {
    theme: Theme;
    usersById: Map<string, UserModel>;
    locale: string;
    teammateNameDisplay: string;

    // "{first} + {count} more", translated.
    formatMore: (first: string, count: number) => string;
};

const USER_FIELD_TYPES = new Set(['user', 'multiuser']);

const toList = (raw: unknown): string[] => (Array.isArray(raw) ? raw : [raw]).filter((item) => item !== null && item !== undefined && item !== '').map(String);

/** The user ids a set of attributes shows, for the caller to look up. */
export function getPostAttributeUserIds(attributes: ResolvedChannelAttribute[]): string[] {
    const ids = new Set<string>();
    for (const attribute of attributes) {
        if (USER_FIELD_TYPES.has(attribute.field.type)) {
            toList(attribute.rawValue).forEach((id) => ids.add(id));
        }
    }
    return [...ids];
}

const mapUsersById = (users: UserModel[]) => new Map(users.map((user) => [user.id, user]));

function joinValues(values: string[], formatMore: ChipTextOptions['formatMore']) {
    if (values.length >= POST_ATTRIBUTE_CHIP_COUNT_THRESHOLD) {
        return formatMore(values[0], values.length - 1);
    }
    return values.join(', ');
}

type AttributeValues = {

    // The names to show, in order. Empty when nothing is left to show.
    values: string[];

    // The colour of the one option the attribute shows, when it shows exactly one.
    singleOptionColor?: string;
};

// The field's options that the value names, in value order. An option id the field no longer has is left out.
function getChosenOptions(attribute: ResolvedChannelAttribute) {
    const options = attribute.field.attrs?.options ?? [];
    return toList(attribute.rawValue).flatMap((id) => options.filter((option) => option.id === id));
}

/**
 * What an attribute shows, one string per value: a select's option name, a multiselect's names,
 * a user's display name, a text value as it is. An option id the field no longer has is left out,
 * like a deleted option on the webapp.
 */
function getAttributeValues(attribute: ResolvedChannelAttribute, {usersById, locale, teammateNameDisplay}: Pick<ChipTextOptions, 'usersById' | 'locale' | 'teammateNameDisplay'>): AttributeValues {
    const {field} = attribute;

    if (USER_FIELD_TYPES.has(field.type)) {
        return {values: toList(attribute.rawValue).map((id) => displayUsername(usersById.get(id), locale, teammateNameDisplay))};
    }

    if (OPTION_BACKED_FIELD_TYPES.has(field.type)) {
        const chosen = getChosenOptions(attribute);
        return {
            values: chosen.map((option) => option.name),
            singleOptionColor: chosen.length === 1 ? chosen[0].color : undefined,
        };
    }

    return {
        values: attribute.displayValues.map((entry) => entry.value).filter(Boolean),
        singleOptionColor: attribute.displayValues.length === 1 ? attribute.displayValues[0].color : undefined,
    };
}

type PostAttributeVisibility = NonNullable<PropertyFieldAttrs['visibility']>;

/** Where a post attribute shows when it has no value. A missing or unknown value means 'when_set'. */
export function getPostAttributeVisibility(field: ChannelAttributeField): PostAttributeVisibility {
    const {visibility} = field.attrs ?? {};
    return visibility === 'always' || visibility === 'hidden' ? visibility : 'when_set';
}

/**
 * Whether the attribute has anything to show: a stored value that names at least one option the
 * field still has, or at least one user, or a non-empty text. A value that resolves to nothing,
 * such as an option-backed value whose options are all gone, counts as no value.
 */
export function hasPostAttributeContent(attribute: ResolvedChannelAttribute): boolean {
    if (!isPropertyValueSet(attribute.rawValue)) {
        return false;
    }

    const {field} = attribute;
    if (USER_FIELD_TYPES.has(field.type)) {
        return toList(attribute.rawValue).length > 0;
    }

    if (OPTION_BACKED_FIELD_TYPES.has(field.type)) {
        return getChosenOptions(attribute).length > 0;
    }

    return attribute.displayValues.some((entry) => Boolean(entry.value));
}

/**
 * What a render of the resolved post attributes depends on. resolvedAttributesSignature knows
 * nothing of a field's visibility, which decides what the chips, the sheet and the post options
 * show, so it is added here.
 */
export function postAttributesSignature(attributes: ResolvedChannelAttribute[]): string {
    return [
        resolvedAttributesSignature(attributes),
        attributes.map((attribute) => getPostAttributeVisibility(attribute.field)).join(','),
    ].join('#');
}

/** Whether the attribute earns a chip under the post: it has content, and it isn't hidden. */
export function isPostAttributeChipVisible(attribute: ResolvedChannelAttribute): boolean {
    return getPostAttributeVisibility(attribute.field) !== 'hidden' && hasPostAttributeContent(attribute);
}

/**
 * Whether the attribute gets a row in the Attributes sheet: never when hidden, always when
 * 'always' (an empty row is something the user can fill in), and once it has content otherwise.
 */
export function isPostAttributeRowVisible(attribute: ResolvedChannelAttribute): boolean {
    const visibility = getPostAttributeVisibility(attribute.field);
    return visibility === 'always' || (visibility === 'when_set' && hasPostAttributeContent(attribute));
}

/**
 * One chip per attribute: the values joined, and three values or more read "{first} + {n} more".
 * The chip takes its option's colour only when it shows exactly one option.
 *
 * Returns undefined when nothing is left to show, or the field is hidden.
 */
export function buildPostAttributeChip(attribute: ResolvedChannelAttribute, options: ChipTextOptions): PostAttributeChipData | undefined {
    if (!isPostAttributeChipVisible(attribute)) {
        return undefined;
    }

    const {values, singleOptionColor} = getAttributeValues(attribute, options);
    return {
        fieldId: attribute.field.id,
        label: getPropertyFieldLabel(attribute.field),
        text: joinValues(values, options.formatMore),
        colors: getPostAttributeChipColors(singleOptionColor, options.theme),
    };
}

export type PostAttributeRowData = {
    fieldId: string;
    label: string;

    // Every value in full. Empty when the post has no value for the field.
    values: string[];

    // Options and users read as chips, one per value. Anything else is text.
    asChips: boolean;

    // Set when the row shows exactly one option with a colour.
    colors?: PostAttributeChipColors;
};

/**
 * One row per attribute that isPostAttributeRowVisible accepts, with every value in full: no
 * "{first} + {n} more", and no limit on length. The colour follows the chip rule.
 */
export function buildPostAttributeRows(attributes: ResolvedChannelAttribute[], {theme, users, locale, teammateNameDisplay}: Pick<ChipTextOptions, 'theme' | 'locale' | 'teammateNameDisplay'> & {users: UserModel[]}): PostAttributeRowData[] {
    const rowOptions = {locale, teammateNameDisplay, usersById: mapUsersById(users)};
    return attributes.filter(isPostAttributeRowVisible).map((attribute) => {
        const {values, singleOptionColor} = getAttributeValues(attribute, rowOptions);
        return {
            fieldId: attribute.field.id,
            label: getPropertyFieldLabel(attribute.field),
            values,
            asChips: USER_FIELD_TYPES.has(attribute.field.type) || OPTION_BACKED_FIELD_TYPES.has(attribute.field.type),
            colors: getPostAttributeChipColors(singleOptionColor, theme),
        };
    });
}

/**
 * The chips to show under a post: the first MAX_VISIBLE_POST_ATTRIBUTE_CHIPS, and how many
 * more there are. `all` holds every chip, for the row's accessibility label.
 */
export function buildPostAttributeChips(attributes: ResolvedChannelAttribute[], {users, ...options}: Omit<ChipTextOptions, 'usersById'> & {users: UserModel[]}) {
    const chipOptions = {...options, usersById: mapUsersById(users)};
    const chips = attributes.flatMap((attribute) => buildPostAttributeChip(attribute, chipOptions) ?? []);
    return {
        all: chips,
        visible: chips.slice(0, MAX_VISIBLE_POST_ATTRIBUTE_CHIPS),
        hiddenCount: Math.max(0, chips.length - MAX_VISIBLE_POST_ATTRIBUTE_CHIPS),
    };
}
