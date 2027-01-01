// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export const DANGER_STYLE = 'danger';

/**
 * The colour for a dialog `style` value (an action button's or a select
 * option's), which takes the same values as a message attachment button.
 * Returns undefined for "default", "primary", no style or an unknown value,
 * so the caller keeps its own look.
 */
export function getDialogStyleColor(style: string | undefined, theme: Theme): string | undefined {
    switch (style) {
        case DANGER_STYLE:
            return theme.errorTextColor;
        case 'success':
        case 'good':
            return theme.onlineIndicator;
        case 'warning':
            return theme.awayIndicator;
    }
    return style && HEX_COLOR.test(style) ? style : undefined;
}
