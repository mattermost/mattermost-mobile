// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {BottomSheetScrollView} from '@gorhom/bottom-sheet';
import React, {useEffect, useMemo} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import FormattedText from '@components/formatted_text';
import {useTheme} from '@context/theme';
import {BottomSheetContent} from '@screens/bottom_sheet';
import {dismissBottomSheet} from '@screens/navigation';
import {buildPostAttributeRows} from '@utils/post_attributes';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import AttributeRow from './attribute_row';

import type UserModel from '@typings/database/models/servers/user';
import type {ResolvedChannelAttribute} from '@utils/channel_attributes';

const messages = defineMessages({
    title: {
        id: 'mobile.post_attributes.sheet_title',
        defaultMessage: 'Attributes',
    },
    unavailable: {
        id: 'mobile.post_attributes.unavailable',
        defaultMessage: 'Attributes unavailable',
    },
});

const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    scrollContent: {
        paddingBottom: 24,
        gap: 16,
    },
    unavailable: {
        color: changeOpacity(theme.centerChannelColor, 0.72),
        ...typography('Body', 200),
    },
}));

type Props = {
    postId: string;

    // The server could not load the post's values: they are not shown, since the ones we hold may be stale.
    unavailable: boolean;
    postDeleted: boolean;
    attributes: ResolvedChannelAttribute[];
    userInfo: {users: UserModel[]; teammateNameDisplay: string};
};

/**
 * Every post attribute the user can see, with its whole value. Read only. The rows come from
 * the database, so a change that reaches it while the sheet is open reaches the row.
 */
const PostAttributesSheet = ({postId, unavailable, postDeleted, attributes, userInfo}: Props) => {
    const intl = useIntl();
    const theme = useTheme();
    const styles = getStyleSheet(theme);
    const {users, teammateNameDisplay} = userInfo;

    const rows = useMemo(() => buildPostAttributeRows(attributes, {
        theme,
        users,
        locale: intl.locale,
        teammateNameDisplay,
    }), [attributes, theme, users, intl.locale, teammateNameDisplay]);

    // Nothing is left to show once the post is gone.
    useEffect(() => {
        if (postDeleted) {
            dismissBottomSheet();
        }
    }, [postDeleted]);

    return (
        <BottomSheetContent
            showButton={false}
            showTitle={true}
            titleSeparator={true}
            title={intl.formatMessage(messages.title)}
            testID='post_attributes_sheet'
        >
            <BottomSheetScrollView
                contentContainerStyle={styles.scrollContent}
                testID={`post_attributes_sheet.${postId}.list`}
            >
                {unavailable ? (
                    <FormattedText
                        {...messages.unavailable}
                        style={styles.unavailable}
                        testID='post_attributes_sheet.unavailable'
                    />
                ) : (
                    rows.map((row) => (
                        <AttributeRow
                            key={row.fieldId}
                            row={row}
                        />
                    ))
                )}
            </BottomSheetScrollView>
        </BottomSheetContent>
    );
};

export default PostAttributesSheet;
