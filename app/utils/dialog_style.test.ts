// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Preferences} from '@constants';

import {getDialogStyleColor} from './dialog_style';

describe('getDialogStyleColor', () => {
    const theme = Preferences.THEMES.denim;

    it('should map named styles to theme colours', () => {
        expect(getDialogStyleColor('danger', theme)).toBe(theme.errorTextColor);
        expect(getDialogStyleColor('success', theme)).toBe(theme.onlineIndicator);
        expect(getDialogStyleColor('good', theme)).toBe(theme.onlineIndicator);
        expect(getDialogStyleColor('warning', theme)).toBe(theme.awayIndicator);
    });

    it('should use a hex colour as is', () => {
        expect(getDialogStyleColor('#3f4350', theme)).toBe('#3f4350');
        expect(getDialogStyleColor('#ABC', theme)).toBe('#ABC');
    });

    it('should leave the default look to the caller', () => {
        expect(getDialogStyleColor(undefined, theme)).toBeUndefined();
        expect(getDialogStyleColor('default', theme)).toBeUndefined();
        expect(getDialogStyleColor('primary', theme)).toBeUndefined();
        expect(getDialogStyleColor('red', theme)).toBeUndefined();
        expect(getDialogStyleColor('#12345', theme)).toBeUndefined();
    });
});
