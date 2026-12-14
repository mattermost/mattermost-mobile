// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useIntl} from 'react-intl';

import {useTheme} from '@context/theme';
import {getHeaderOptions, useNavigationHeader} from '@hooks/navigation_header';
import {usePropsFromParams} from '@hooks/props_from_params';
import ChannelRequiredAttributesScreen from '@screens/channel_required_attributes';
import {
    channelRequiredAttributesTitles,
    type ChannelRequiredAttributesAction,
} from '@screens/channel_required_attributes/channel_required_attributes';

type ChannelRequiredAttributesProps = {
    channelId: string;
    action: ChannelRequiredAttributesAction;
}

export default function ChannelRequiredAttributesRoute() {
    const theme = useTheme();
    const intl = useIntl();
    const {channelId, action} = usePropsFromParams<ChannelRequiredAttributesProps>();

    useNavigationHeader({
        showWhenPushed: true,
        headerOptions: {
            headerTitle: intl.formatMessage(channelRequiredAttributesTitles[action]),
            ...getHeaderOptions(theme),
        },
    });

    return (
        <ChannelRequiredAttributesScreen
            channelId={channelId}
            action={action}
        />
    );
}
