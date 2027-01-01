// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Screens} from '@constants';
import BottomSheet from '@screens/bottom_sheet';
import BottomSheetStore from '@store/bottom_sheet_store';

export default function GenericBottomSheetRoute() {
    const {bottom} = useSafeAreaInsets();
    const snapPoints = BottomSheetStore.getSnapPoints();

    // with only the closed snap point, the scroll view measures the open height including its padding.
    const enableDynamicSizing = snapPoints?.length === 1;
    const renderContent = BottomSheetStore.getRenderContentCallback();

    if (typeof snapPoints?.[1] === 'number') {
        snapPoints[1] += bottom;
    }

    const keyboardBehavior = BottomSheetStore.getKeyboardBehavior();

    return (
        <BottomSheet
            screen={Screens.GENERIC_BOTTOM_SHEET}
            renderContent={renderContent!}
            footerComponent={BottomSheetStore.getFooterComponent()}
            snapPoints={snapPoints}
            enableDynamicSizing={enableDynamicSizing}
            contentStyle={enableDynamicSizing && {paddingTop: 0, paddingHorizontal: 0}}
            keyboardBehavior={keyboardBehavior}
        />
    );
}
