// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {StyleSheet, type StyleProp, type TextStyle, type ViewStyle} from 'react-native';

import Preferences from '@constants/preferences';
import {renderWithIntlAndTheme} from '@test/intl-test-helper';

import AttributeChip from './index';

const LONG_VALUE = 'UNCLASSIFIED//FOUO//NOFORN';

describe('AttributeChip', () => {
    it('should always render the value as text, so color is never the only carrier of meaning', () => {
        const {getByText} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value='SECRET'
                color='#FF0000'
            />,
        );

        expect(getByText('SECRET')).toBeTruthy();
    });

    it('should announce the attribute alongside the value by default', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value='SECRET'
                testID='chip'
            />,
        );

        expect(getByTestId('chip.value').props.accessibilityLabel).toBe('classification: SECRET');
    });

    it('should announce the value alone where the label is already visible beside it', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value='SECRET'
                announceLabel={false}
                testID='chip'
            />,
        );

        expect(getByTestId('chip.value').props.accessibilityLabel).toBe('SECRET');
    });

    it('should truncate a long value in the header, where the row budget is fixed', () => {
        const {getByText, getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value={LONG_VALUE}
                variant='header'
                testID='chip'
            />,
        );

        expect(getByText('UNCLASSIFIED//F…')).toBeTruthy();
        expect(getByTestId('chip.value').props.numberOfLines).toBe(1);
        expect(getByTestId('chip.value').props.ellipsizeMode).toBe('tail');
    });

    it('should render a long value in full in a picker, where two markings can share a prefix', () => {
        const {getByText, getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value={LONG_VALUE}
                variant='option'
                testID='chip'
            />,
        );

        expect(getByText(LONG_VALUE)).toBeTruthy();

        // RTL renders the full text regardless of numberOfLines, so assert the
        // truncation props are absent.
        expect(getByTestId('chip.value').props.numberOfLines).toBeUndefined();
        expect(getByTestId('chip.value').props.ellipsizeMode).toBeUndefined();
    });

    it('should announce the untruncated value even when the text is truncated', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value={LONG_VALUE}
                variant='header'
                testID='chip'
            />,
        );

        expect(getByTestId('chip.value').props.accessibilityLabel).toBe(`classification: ${LONG_VALUE}`);
    });

    it('should fall back to the neutral treatment for a malformed color', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value='SECRET'
                color='not-a-color'
                testID='chip'
            />,
        );

        // The container must not take an unparseable background: an unknown
        // foreground on an unknown background is the one unreadable outcome.
        const style = getByTestId('chip').props.style.flat();
        expect(style.some((s: {backgroundColor?: string}) => s?.backgroundColor === 'not-a-color')).toBe(false);
    });

    it('should use the option color as the background when it is valid', () => {
        const {getByTestId} = renderWithIntlAndTheme(
            <AttributeChip
                label='classification'
                value='SECRET'
                color='#FF0000'
                testID='chip'
            />,
        );

        const style = getByTestId('chip').props.style.flat();
        expect(style.some((s: {backgroundColor?: string}) => s?.backgroundColor === '#FF0000')).toBe(true);
    });

    describe('post variant', () => {
        const flatten = (style: unknown) => StyleSheet.flatten(style as StyleProp<TextStyle & ViewStyle>);

        it('should be 18pt tall with 5pt of padding, and use the 10pt semibold text with 0.2 letter spacing', () => {
            const {getByTestId} = renderWithIntlAndTheme(
                <AttributeChip
                    label='note'
                    value='Value'
                    variant='post'
                    testID='chip'
                />,
            );

            const container = flatten(getByTestId('chip').props.style);
            const text = flatten(getByTestId('chip.value').props.style);
            expect(container.paddingHorizontal).toBe(5);
            expect((Number(container.paddingVertical) * 2) + Number(text.lineHeight)).toBe(18);
            expect(container.borderRadius).toBe(4);
            expect(container.flexShrink).toBe(1);
            expect(text.fontSize).toBe(10);
            expect(text.fontWeight).toBe('600');
            expect(text.letterSpacing).toBe(0.2);
        });

        it('should show a neutral chip as stored, in the full text color', () => {
            const {getByText, getByTestId} = renderWithIntlAndTheme(
                <AttributeChip
                    label='note'
                    value='A fairly long value'
                    variant='post'
                    testID='chip'
                />,
            );

            expect(getByText('A fairly long value')).toBeTruthy();
            const text = flatten(getByTestId('chip.value').props.style);
            expect(text.textTransform).toBeUndefined();
            expect(text.color).toBe(Preferences.THEMES.denim.centerChannelColor);
        });

        it('should uppercase a coloured chip', () => {
            const {getByTestId} = renderWithIntlAndTheme(
                <AttributeChip
                    label='note'
                    value='Secret'
                    color='#C8102E'
                    variant='post'
                    testID='chip'
                />,
            );

            expect(flatten(getByTestId('chip.value').props.style).textTransform).toBe('uppercase');
            expect(flatten(getByTestId('chip').props.style).backgroundColor).toBe('#C8102E');
        });

        it('should truncate a long value to one line with an ellipsis', () => {
            const {getByTestId} = renderWithIntlAndTheme(
                <AttributeChip
                    label='note'
                    value={'a very long value '.repeat(10)}
                    variant='post'
                    testID='chip'
                />,
            );

            expect(getByTestId('chip.value').props.numberOfLines).toBe(1);
            expect(getByTestId('chip.value').props.ellipsizeMode).toBe('tail');
        });

        it('should use the given text color instead of deriving it from the background', () => {
            const {getByTestId} = renderWithIntlAndTheme(
                <AttributeChip
                    label='note'
                    value='Value'
                    color='rgba(0, 0, 255, 0.92)'
                    textColor='#FFF'
                    variant='post'
                    testID='chip'
                />,
            );

            expect(flatten(getByTestId('chip').props.style).backgroundColor).toBe('rgba(0, 0, 255, 0.92)');
            expect(flatten(getByTestId('chip.value').props.style).color).toBe('#FFF');
        });
    });
});
