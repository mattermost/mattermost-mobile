// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useMemo, useState} from 'react';
import {useIntl} from 'react-intl';
import {Platform, StyleSheet, View} from 'react-native';
import {type Edge, SafeAreaView} from 'react-native-safe-area-context';

import {markLocalFileAccessed} from '@actions/local/file';
import FileResults from '@components/files_search/file_results';
import Search from '@components/search';
import {Screens} from '@constants';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import useAndroidHardwareBackHandler from '@hooks/android_back_handler';
import {navigateBack} from '@screens/navigation';
import {changeOpacity, getKeyboardAppearanceFromTheme} from '@utils/theme';

import EmptyState from './empty_state';

import type ChannelModel from '@typings/database/models/servers/channel';

const TEST_ID = 'downloaded_files';

const styles = StyleSheet.create({
    flex: {
        flex: 1,
    },
    searchBar: {
        marginLeft: 20,
        marginRight: Platform.select({ios: 12, default: 20}),
        marginVertical: 20,
    },
    noPaddingTop: {paddingTop: 0},
});

const edges: Edge[] = ['bottom', 'left', 'right'];

const emptyState = <EmptyState/>;

type Props = {
    canDownloadFiles: boolean;
    enableSecureFilePreview: boolean;
    fileChannels: ChannelModel[];
    fileInfos: FileInfo[];
    publicLinkEnabled: boolean;
};

function DownloadedFiles({
    canDownloadFiles,
    enableSecureFilePreview,
    fileChannels,
    fileInfos,
    publicLinkEnabled,
}: Props) {
    const theme = useTheme();
    const serverUrl = useServerUrl();
    const {formatMessage} = useIntl();
    const [term, setTerm] = useState('');

    useAndroidHardwareBackHandler(Screens.DOWNLOADED_FILES, navigateBack);

    const filteredFileInfos = useMemo(() => {
        const lowerTerm = term.trim().toLowerCase();
        if (!lowerTerm) {
            return fileInfos;
        }
        return fileInfos.filter((file) => file.name.toLowerCase().includes(lowerTerm));
    }, [fileInfos, term]);

    const clearSearch = useCallback(() => {
        setTerm('');
    }, []);

    const onPreviewOpened = useCallback((file: FileInfo) => {
        if (file.id && file.localPath) {
            markLocalFileAccessed(serverUrl, file.id, file.localPath);
        }
    }, [serverUrl]);

    return (
        <SafeAreaView
            edges={edges}
            style={styles.flex}
            testID={`${TEST_ID}.screen`}
        >
            <View style={styles.searchBar}>
                <Search
                    testID={`${TEST_ID}.search_bar`}
                    placeholder={formatMessage({id: 'search_bar.search', defaultMessage: 'Search'})}
                    cancelButtonTitle={formatMessage({id: 'mobile.post.cancel', defaultMessage: 'Cancel'})}
                    placeholderTextColor={changeOpacity(theme.centerChannelColor, 0.5)}
                    onChangeText={setTerm}
                    onCancel={clearSearch}
                    autoCapitalize='none'
                    keyboardAppearance={getKeyboardAppearanceFromTheme(theme)}
                    value={term}
                />
            </View>
            <FileResults
                canDownloadFiles={canDownloadFiles}
                enableSecureFilePreview={enableSecureFilePreview}
                fileChannels={fileChannels}
                fileInfos={filteredFileInfos}
                paddingTop={styles.noPaddingTop}
                publicLinkEnabled={publicLinkEnabled}
                searchValue={term}
                showResultsCount={false}
                emptyState={term ? undefined : emptyState}
                onPreviewOpened={onPreviewOpened}
            />
        </SafeAreaView>
    );
}

export default DownloadedFiles;
