// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {OPTION_BACKED_FIELD_TYPES} from '@constants/channel_attributes';
import {MAX_VISIBLE_POST_ATTRIBUTE_CHIPS, POST_ATTRIBUTE_CHIP_COUNT_THRESHOLD} from '@constants/post_attributes';
import {
    getPropertyFieldLabel,
    isPropertyValueSet,
    resolveChannelAttributes,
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
 * Every post attribute the post has a value for, in display order. Resolves like a channel
 * attribute: options by id, sorted by sort_order then name. A user value keeps its raw user
 * ids in displayValues, for the chip to turn into names.
 */
export function resolvePostAttributes(fields: ChannelAttributeField[], values: ChannelAttributeValue[]): ResolvedChannelAttribute[] {
    return resolveChannelAttributes(fields, values).filter((attribute) => isPropertyValueSet(attribute.rawValue));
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

function joinValues(values: string[], formatMore: ChipTextOptions['formatMore']) {
    if (values.length >= POST_ATTRIBUTE_CHIP_COUNT_THRESHOLD) {
        return formatMore(values[0], values.length - 1);
    }
    return values.join(', ');
}

/**
 * One chip per attribute: a select's option name, a multiselect's names joined, a user's
 * display name, a text value as it is. Three values or more read "{first} + {n} more". The
 * chip takes its option's colour only when it shows exactly one option.
 *
 * An option id the field no longer has is left out, like a deleted option on the webapp.
 * Returns undefined when nothing is left to show.
 */
export function buildPostAttributeChip(attribute: ResolvedChannelAttribute, {theme, usersById, locale, teammateNameDisplay, formatMore}: ChipTextOptions): PostAttributeChipData | undefined {
    const {field} = attribute;
    let values: string[];
    let singleOptionColor: string | undefined;

    if (USER_FIELD_TYPES.has(field.type)) {
        values = toList(attribute.rawValue).map((id) => displayUsername(usersById.get(id), locale, teammateNameDisplay));
    } else if (OPTION_BACKED_FIELD_TYPES.has(field.type)) {
        const options = field.attrs?.options ?? [];
        const chosen = toList(attribute.rawValue).flatMap((id) => options.filter((option) => option.id === id));
        values = chosen.map((option) => option.name);
        singleOptionColor = chosen.length === 1 ? chosen[0].color : undefined;
    } else {
        values = attribute.displayValues.map((entry) => entry.value).filter(Boolean);
        singleOptionColor = attribute.displayValues.length === 1 ? attribute.displayValues[0].color : undefined;
    }

    if (!values.length) {
        return undefined;
    }

    return {
        fieldId: field.id,
        label: getPropertyFieldLabel(field),
        text: joinValues(values, formatMore),
        colors: getPostAttributeChipColors(singleOptionColor, theme),
    };
}

/**
 * The chips to show under a post: the first MAX_VISIBLE_POST_ATTRIBUTE_CHIPS, and how many
 * more there are.
 */
export function buildPostAttributeChips(attributes: ResolvedChannelAttribute[], {users, ...options}: Omit<ChipTextOptions, 'usersById'> & {users: UserModel[]}) {
    const chipOptions = {...options, usersById: new Map(users.map((user) => [user.id, user]))};
    const chips = attributes.flatMap((attribute) => buildPostAttributeChip(attribute, chipOptions) ?? []);
    return {
        visible: chips.slice(0, MAX_VISIBLE_POST_ATTRIBUTE_CHIPS),
        hiddenCount: Math.max(0, chips.length - MAX_VISIBLE_POST_ATTRIBUTE_CHIPS),
    };
}
