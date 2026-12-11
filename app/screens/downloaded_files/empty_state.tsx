// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {View} from 'react-native';

import FormattedText from '@components/formatted_text';
import SearchFilesIllustration from '@components/no_results_with_term/search_files_illustration';
import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

const TEST_ID = 'downloaded_files.empty';

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        flexGrow: 1,
        paddingHorizontal: 32,
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        color: theme.centerChannelColor,
        textAlign: 'center',
        ...typography('Heading', 400, 'SemiBold'),
    },
    paragraph: {
        marginTop: 8,
        textAlign: 'center',
        color: changeOpacity(theme.centerChannelColor, 0.72),
        ...typography('Body', 200),
    },
}));

const EmptyState = () => {
    const theme = useTheme();
    const styles = getStyleSheet(theme);

    return (
        <View style={styles.container}>
            <SearchFilesIllustration/>
            <FormattedText
                id='downloaded_files.empty.title'
                defaultMessage='No downloaded files'
                style={styles.title}
                testID={`${TEST_ID}.title`}
            />
            <FormattedText
                id='downloaded_files.empty.paragraph'
                defaultMessage='Files you open or save will show here.'
                style={styles.paragraph}
                testID={`${TEST_ID}.paragraph`}
            />
        </View>
    );
};

export default EmptyState;
