// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import moment from 'moment';
import mtz from 'moment-timezone';
import React, {useMemo} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {fetchTeamAndChannelMembership} from '@actions/remote/user';
import {getDialablePhones, NO_PHONES} from '@calls/utils';
import {Screens} from '@constants';
import {useServerUrl} from '@context/server';
import useDidMount from '@hooks/did_mount';
import {useDmGmStartDenial} from '@hooks/dm_gm_start';
import {getLocaleFromLanguage} from '@i18n';
import BottomSheet from '@screens/bottom_sheet';
import {bottomSheetSnapPoint} from '@utils/helpers';
import {getUserCustomStatus, getUserTimezone, isBot, isCustomStatusExpired, isDeactivated} from '@utils/user';

import ManageUserOptions, {DIVIDER_MARGIN} from './manage_user_options';
import UserProfileOptions, {getSendMessageAvailability, isSendMessageDisabled, SendMessageAvailability, START_DENIED_CAPTION_HEIGHT, type OptionsType} from './options';
import UserProfileTitle, {HEADER_TEXT_HEIGHT} from './title';
import UserInfo from './user_info';

import type {CustomAttributeSet} from '@typings/api/custom_profile_attributes';
import type UserModel from '@typings/database/models/servers/user';
import type {AvailableScreens} from '@typings/screens/navigation';

type Props = {
    canChangeMemberRoles: boolean;
    channelId?: string;
    currentUserId: string;
    enablePostIconOverride: boolean;
    enablePostUsernameOverride: boolean;
    isChannelAdmin: boolean;
    canManageAndRemoveMembers?: boolean;
    isCustomStatusEnabled: boolean;
    isDirectMessageWithUser: boolean;
    isDefaultChannel: boolean;
    isMilitaryTime: boolean;
    isSystemAdmin: boolean;
    isTeamAdmin: boolean;
    manageMode?: boolean;
    location?: AvailableScreens;
    teamId: string;
    teammateDisplayName: string;
    user: UserModel;
    userIconOverride?: string;
    usernameOverride?: string;
    hideGuestTags: boolean;
    enableCustomAttributes: boolean;
    customAttributesSet?: CustomAttributeSet;
}

const TITLE_HEIGHT = 118;
const OPTIONS_HEIGHT = 82;
const SINGLE_OPTION_HEIGHT = 68;
const LABEL_HEIGHT = 58;
const EXTRA_HEIGHT = 60;
const MANAGE_ICON_HEIGHT = 72;

const messages = defineMessages({
    manageMember: {
        id: 'mobile.manage_members.manage_member',
        defaultMessage: 'Manage member',
    },
});
const channelContextScreens: AvailableScreens[] = [Screens.CHANNEL, Screens.THREAD];

type ShouldShowUserProfileOptionsProps = {
    channelContext: boolean;
    isDirectMessageWithUser: boolean;
    manageMode: boolean;
    override: boolean;
};

export function shouldShowUserProfileOptions({
    channelContext,
    isDirectMessageWithUser,
    manageMode,
    override,
}: ShouldShowUserProfileOptionsProps) {
    return (!isDirectMessageWithUser || !channelContext) && !override && !manageMode;
}

const UserProfile = ({
    canChangeMemberRoles,
    canManageAndRemoveMembers,
    channelId,
    currentUserId,
    enablePostIconOverride,
    enablePostUsernameOverride,
    isChannelAdmin,
    isCustomStatusEnabled,
    isDefaultChannel,
    isDirectMessageWithUser,
    isMilitaryTime,
    isSystemAdmin,
    isTeamAdmin,
    location,
    manageMode = false,
    teamId,
    teammateDisplayName,
    user,
    userIconOverride,
    usernameOverride,
    hideGuestTags,
    enableCustomAttributes,
    customAttributesSet,
}: Props) => {
    const {formatMessage, locale} = useIntl();
    const serverUrl = useServerUrl();
    const channelContext = location ? channelContextScreens.includes(location) : false;
    const showOptions: OptionsType = channelContext && !user.isBot ? 'all' : 'message';
    const override = Boolean(userIconOverride || usernameOverride);
    const {bottom} = useSafeAreaInsets();
    const timezone = getUserTimezone(user);
    const customStatus = getUserCustomStatus(user);
    let localTime: string|undefined;

    if (timezone) {
        moment.locale(getLocaleFromLanguage(locale).toLowerCase());
        let format = 'HH:mm';
        if (!isMilitaryTime) {
            const localeFormat = moment.localeData().longDateFormat('LT');
            format = localeFormat?.includes('A') ? localeFormat : 'h:mm A';
        }
        localTime = mtz.tz(Date.now(), timezone).format(format);
    }

    const showCustomStatus = isCustomStatusEnabled && Boolean(customStatus) && !user.isBot && !isCustomStatusExpired(user);
    const canShowUserProfileOptions = shouldShowUserProfileOptions({
        channelContext,
        isDirectMessageWithUser,
        manageMode,
        override,
    });

    // Messaging someone the user has no DM with yet starts one, which a policy may prevent.
    const startDenial = useDmGmStartDenial([user.id], canShowUserProfileOptions);
    const sendMessage = getSendMessageAvailability(startDenial);
    const showUserProfileOptions = canShowUserProfileOptions && !(showOptions === 'message' && sendMessage === SendMessageAvailability.Hidden);
    const showNickname = Boolean(user.nickname) && !override && !user.isBot && !manageMode;
    const showPosition = Boolean(user.position) && !override && !user.isBot && !manageMode;
    const showLocalTime = Boolean(localTime) && !override && !user.isBot && !manageMode;

    // The server rejects calling yourself, a bot or a deactivated user.
    const phones = useMemo(() => {
        if (user.id === currentUserId || isBot(user) || isDeactivated(user)) {
            return NO_PHONES;
        }
        return getDialablePhones(Object.values(customAttributesSet ?? {}));
    }, [customAttributesSet, user, currentUserId]);

    const headerText = manageMode ? formatMessage(messages.manageMember) : undefined;

    const snapPoints = useMemo(() => {
        let title = TITLE_HEIGHT;

        if (headerText) {
            title += HEADER_TEXT_HEIGHT;
        }

        if (showUserProfileOptions) {
            title += showOptions === 'all' ? OPTIONS_HEIGHT : SINGLE_OPTION_HEIGHT;
            if (isSendMessageDisabled(sendMessage)) {
                title += START_DENIED_CAPTION_HEIGHT;
            }
        }

        const optionsCount = [
            showCustomStatus,
            showNickname,
            showPosition,
            showLocalTime,
        ].reduce((acc, v) => {
            return v ? acc + 1 : acc;
        }, 0);

        if (manageMode) {
            title += DIVIDER_MARGIN * 2;
            if (canChangeMemberRoles) {
                title += SINGLE_OPTION_HEIGHT; // roles button
            }
            if (canManageAndRemoveMembers) {
                title += SINGLE_OPTION_HEIGHT; // roles button
            }
        }

        const extraHeight = manageMode ? 0 : (EXTRA_HEIGHT - bottom);

        return [
            1,
            bottomSheetSnapPoint(optionsCount, LABEL_HEIGHT) + title + extraHeight,
            '90%',
        ];
    }, [
        headerText,
        showUserProfileOptions,
        sendMessage,
        showCustomStatus,
        showNickname,
        showPosition,
        showLocalTime,
        manageMode,
        bottom,
        showOptions,
        canChangeMemberRoles,
        canManageAndRemoveMembers,
    ]);

    useDidMount(() => {
        if (currentUserId !== user.id) {
            fetchTeamAndChannelMembership(serverUrl, user.id, teamId, channelId);
        }
    });

    const renderContent = () => {
        return (
            <>
                <UserProfileTitle
                    enablePostIconOverride={enablePostIconOverride}
                    enablePostUsernameOverride={enablePostUsernameOverride}
                    headerText={headerText}
                    imageSize={manageMode ? MANAGE_ICON_HEIGHT : undefined}
                    isChannelAdmin={isChannelAdmin}
                    isSystemAdmin={isSystemAdmin}
                    isTeamAdmin={isTeamAdmin}
                    teammateDisplayName={teammateDisplayName}
                    user={user}
                    userIconOverride={userIconOverride}
                    usernameOverride={usernameOverride}
                    hideGuestTags={hideGuestTags}
                />
                {showUserProfileOptions &&
                    <UserProfileOptions
                        location={location}
                        sendMessage={sendMessage}
                        type={showOptions}
                        username={user.username}
                        userId={user.id}
                        phones={phones}
                    />
                }
                {!manageMode && (
                    <UserInfo
                        localTime={localTime}
                        showCustomStatus={showCustomStatus}
                        showNickname={showNickname}
                        showPosition={showPosition}
                        showLocalTime={showLocalTime}
                        user={user}
                        enableCustomAttributes={enableCustomAttributes}
                        customAttributesSet={customAttributesSet}
                        callTargetUserId={phones.length ? user.id : undefined}
                    />
                )}
                {manageMode && channelId && (canManageAndRemoveMembers || canChangeMemberRoles) &&
                    <ManageUserOptions
                        canChangeMemberRoles={canChangeMemberRoles}
                        channelId={channelId}
                        isDefaultChannel={isDefaultChannel}
                        isChannelAdmin={isChannelAdmin}
                        userId={user.id}
                    />
                }
            </>
        );
    };

    return (
        <BottomSheet
            renderContent={renderContent}
            screen={Screens.USER_PROFILE}
            initialSnapIndex={1}
            snapPoints={snapPoints}
            testID='user_profile'
        />
    );
};

export default UserProfile;
