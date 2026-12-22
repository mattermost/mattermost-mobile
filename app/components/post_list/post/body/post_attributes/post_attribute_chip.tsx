// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import AttributeChip from '@components/attribute_chip';

import type {PostAttributeChipData} from '@utils/post_attributes';

type Props = {
    chip: PostAttributeChipData;
    testID: string;
};

const PostAttributeChip = ({chip, testID}: Props) => {
    return (
        <AttributeChip
            label={chip.label}
            value={chip.text}
            color={chip.colors?.backgroundColor}
            textColor={chip.colors?.color}
            variant='post'
            testID={testID}
        />
    );
};

export default PostAttributeChip;
