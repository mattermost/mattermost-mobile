// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback} from 'react';
import {defineMessages} from 'react-intl';

import {BaseOption} from '@components/common_post_options';
import {dismissBottomSheet} from '@screens/navigation';
import {showPostAttributesSheet} from '@screens/post_attributes/show';

const messages = defineMessages({
    attributes: {
        id: 'mobile.post_attributes.option',
        defaultMessage: 'Attributes',
    },
});

type Props = {
    postId: string;
}

const AttributesOption = ({postId}: Props) => {
    const onPress = useCallback(async () => {
        await dismissBottomSheet();
        showPostAttributesSheet(postId);
    }, [postId]);

    return (
        <BaseOption
            message={messages.attributes}
            iconName='format-list-bulleted'
            onPress={onPress}
            testID='post_options.attributes.option'
        />
    );
};

export default AttributesOption;
