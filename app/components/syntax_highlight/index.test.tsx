// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {Platform, ScrollView} from 'react-native';

import CodeScreen from '@screens/code';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import CodeHighlightRenderer from './renderer';

import Highlighter from './index';

// Use the CommonJS highlighter without the ESM-only Prism languages.
jest.mock('react-syntax-highlighter', () => jest.requireActual('react-syntax-highlighter/dist/cjs/light'));
jest.mock('react-syntax-highlighter/create-element', () => jest.requireActual('react-syntax-highlighter/dist/cjs/create-element'));

describe('Highlighter', () => {
    const originalOS = Platform.OS;
    const code = 'long line '.repeat(50).trim();
    const props = {code, language: 'text', textStyle: {}};

    afterEach(() => {
        Platform.OS = originalOS;
    });

    it('should let horizontal swipes start below a single line of selectable code in the Code panel', () => {
        Platform.OS = 'android';
        const {UNSAFE_getByType: getByType, getByText} = renderWithIntlAndTheme(<CodeScreen {...props}/>);

        const renderer = getByType(CodeHighlightRenderer);
        expect(getByText(code)).toBeTruthy();
        expect(renderer.props.selectable).toBe(true);
        expect(getByType(ScrollView).props.horizontal).toBe(true);
        expect(renderer.parent).toHaveStyle({flex: 1});
    });

    it('should fill the panel even when text selection is disabled', () => {
        const {root, UNSAFE_getByType: getByType} = renderWithIntlAndTheme(
            <Highlighter
                {...props}
                fullScreen={true}
            />,
        );

        expect(root).toHaveStyle({flex: 1});
        expect(getByType(CodeHighlightRenderer).parent).toHaveStyle({flex: 1});
    });

    it('should keep inline previews sized to their content', () => {
        const {root, UNSAFE_getByType: getByType} = renderWithIntlAndTheme(<Highlighter {...props}/>);

        expect(root).not.toHaveStyle({flex: 1});
        expect(getByType(CodeHighlightRenderer).parent).not.toHaveStyle({flex: 1});
    });
});
