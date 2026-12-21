// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {StyleSheet} from 'react-native';

import {CHANNEL_LIST_MAX_FONT_SIZE_MULTIPLIER} from '@constants/view';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import Search from './index';

test('Search Field should match snapshot', () => {
    const {toJSON} = renderWithIntlAndTheme(
        <Search/>,
    );

    expect(toJSON()).toMatchSnapshot();
});

test('Search Field should grow with its placeholder instead of clipping it at larger text sizes', () => {
    const {getByTestId, getByText} = renderWithIntlAndTheme(
        <Search/>,
    );

    const containerStyle = StyleSheet.flatten(getByTestId('channel_list_subheader.search_field.button').props.style);
    expect(containerStyle.height).toBeUndefined();
    expect(containerStyle.minHeight).toBe(40);

    const placeholder = getByText('Find channels...');
    expect(placeholder.props.maxFontSizeMultiplier).toBe(CHANNEL_LIST_MAX_FONT_SIZE_MULTIPLIER);
    expect(placeholder.props.numberOfLines).toBe(1);
});
