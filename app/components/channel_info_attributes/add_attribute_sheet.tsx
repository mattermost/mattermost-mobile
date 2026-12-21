// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {BottomSheetFlatList} from '@gorhom/bottom-sheet';
import React, {useCallback} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {type ListRenderItemInfo} from 'react-native';

import OptionItem, {ITEM_HEIGHT} from '@components/option_item';
import {usePreventDoubleTap} from '@hooks/utils';
import BottomSheetContent, {TITLE_HEIGHT} from '@screens/bottom_sheet/content';
import {getPropertyFieldLabel, type ResolvedChannelAttribute} from '@utils/channel_attributes';
import {bottomSheetSnapPoint} from '@utils/helpers';

export const addAttributeMessages = defineMessages({
    add: {
        id: 'channel_attributes.info.add',
        defaultMessage: 'Add attribute',
    },
});

// Beyond this many rows the sheet can be dragged up to the shared 80% ceiling.
const VISIBLE_ROWS = 5;

export function getAddAttributeSheetSnapPoints(count: number): Array<string | number> {
    const snapPoints: Array<string | number> = [1, bottomSheetSnapPoint(Math.min(count, VISIBLE_ROWS), ITEM_HEIGHT) + TITLE_HEIGHT];
    if (count > VISIBLE_ROWS) {
        snapPoints.push('80%');
    }
    return snapPoints;
}

type Props = {
    attributes: ResolvedChannelAttribute[];
    onSelect: (fieldId: string) => Promise<void>;
};

const keyExtractor = (attribute: ResolvedChannelAttribute) => attribute.field.id;

const AddAttributeSheet = ({attributes, onSelect}: Props) => {
    const intl = useIntl();

    // A second tap before the sheet closes would open a second editor.
    const handleSelect = usePreventDoubleTap(useCallback((fieldId: string | boolean) => {
        if (typeof fieldId === 'string') {
            onSelect(fieldId);
        }
    }, [onSelect]));

    const renderItem = useCallback(({item}: ListRenderItemInfo<ResolvedChannelAttribute>) => (
        <OptionItem
            label={getPropertyFieldLabel(item.field)}
            type='default'
            value={item.field.id}
            action={handleSelect}
            testID={`channel_info.attributes.add_sheet.${item.field.name}`}
        />
    ), [handleSelect]);

    return (
        <BottomSheetContent
            showButton={false}
            showTitle={true}
            testID='channel_info.attributes.add_sheet'
            title={intl.formatMessage(addAttributeMessages.add)}
        >
            <BottomSheetFlatList
                data={attributes}
                renderItem={renderItem}
                keyExtractor={keyExtractor}
            />
        </BottomSheetContent>
    );
};

export default AddAttributeSheet;
