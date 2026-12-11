// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useIntl} from 'react-intl';

import {useAppNavigationHeader} from '@hooks/navigation_header';
import DownloadedFilesScreen from '@screens/downloaded_files';

export default function DownloadedFilesRoute() {
    const intl = useIntl();

    useAppNavigationHeader(
        intl.formatMessage({id: 'downloaded_files.title', defaultMessage: 'Downloaded files'}),
        false,
        0,
        false,
        'downloaded_files.screen.title',
    );

    return <DownloadedFilesScreen/>;
}
