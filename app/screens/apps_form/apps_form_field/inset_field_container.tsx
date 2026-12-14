// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {View} from 'react-native';

import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        marginHorizontal: 20,
        marginTop: 20,
    },
    bordered: {
        backgroundColor: theme.centerChannelBg,
        borderColor: changeOpacity(theme.centerChannelColor, 0.16),
        borderRadius: 8,
        borderWidth: 1,
        overflow: 'hidden',
    },
}));

type Props = {
    children: React.ReactNode;

    // Fields with no floating variant sit in a rounded card so they line up
    // with the floating inputs around them.
    bordered?: boolean;
    testID?: string;
};

/**
 * Insets a field from the screen edges in a grid row's view, where fields are
 * laid out like the app's floating-label forms.
 */
const InsetFieldContainer = ({children, bordered = false, testID}: Props) => {
    const theme = useTheme();
    const style = getStyleSheet(theme);

    return (
        <View
            style={[style.container, bordered && style.bordered]}
            testID={testID}
        >
            {children}
        </View>
    );
};

export default InsetFieldContainer;
