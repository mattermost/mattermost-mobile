// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {BottomSheetFooter, type BottomSheetFooterProps, SHEET_STATE, useBottomSheet, useBottomSheetInternal} from '@gorhom/bottom-sheet';
import React, {useCallback, useMemo} from 'react';
import {Platform, View, type ViewStyle} from 'react-native';
import {type SharedValue} from 'react-native-reanimated';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import EmojiCategoryBar from '@components/emoji_category_bar';
import {useTheme} from '@context/theme';
import {useIsTablet, useKeyboardHeight} from '@hooks/device';
import {selectEmojiCategoryBarSection} from '@hooks/emoji_category_bar';

function waitForSheetExtended(animatedSheetState: SharedValue<number>, callback: () => void, depth = 250) {
    if (animatedSheetState.value === SHEET_STATE.EXTENDED) {
        callback();
    } else if (depth > 0) {
        requestAnimationFrame(() => waitForSheetExtended(animatedSheetState, callback, depth - 1));
    }
}

const PickerFooter = (props: BottomSheetFooterProps) => {
    const theme = useTheme();
    const isTablet = useIsTablet();
    const keyboardHeight = useKeyboardHeight();
    const insets = useSafeAreaInsets();
    const {animatedSheetState} = useBottomSheetInternal();
    const {expand} = useBottomSheet();

    const scrollToIndex = useCallback((index: number) => {
        if (animatedSheetState.value === SHEET_STATE.EXTENDED) {
            selectEmojiCategoryBarSection(index);
            return;
        }
        expand();

        waitForSheetExtended(animatedSheetState, () => {
            selectEmojiCategoryBarSection(index);
        });
    }, [animatedSheetState, expand]);

    const footerStyle = useMemo<ViewStyle>(() => ({
        width: isTablet ? '60%' : '100%',
        alignSelf: 'center',
        backgroundColor: theme.centerChannelBg,
        paddingBottom: keyboardHeight > 0 || (isTablet && Platform.OS === 'ios') ? 0 : insets.bottom,
    }), [insets.bottom, isTablet, keyboardHeight, theme.centerChannelBg]);

    return (
        <BottomSheetFooter {...props}>
            <View style={footerStyle}>
                <EmojiCategoryBar onSelect={scrollToIndex}/>
            </View>
        </BottomSheetFooter>
    );
};

export default PickerFooter;
