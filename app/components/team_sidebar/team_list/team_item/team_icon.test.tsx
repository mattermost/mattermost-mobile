// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import TeamIcon from './team_icon';

describe('TeamIcon', () => {
    it('should keep the team initials at a fixed size so they fit the icon at larger text sizes', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <TeamIcon
                id='team_id'
                lastIconUpdate={0}
                displayName='Design Team'
                selected={false}
                testID='team_icon'
            />,
        );

        const initials = getByTestId('team_icon.display_name_abbreviation');
        expect(initials).toHaveTextContent('De');
        expect(initials.props.allowFontScaling).toBe(false);
    });
});
