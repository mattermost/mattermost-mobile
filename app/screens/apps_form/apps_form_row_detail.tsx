// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo} from 'react';
import {View} from 'react-native';

import {AppFieldTypes} from '@constants/apps';

import AppsFormRowActions from './apps_form_row_actions';

type Props = {

    // The row being edited: a collapsible whose children are its fields.
    row: AppField;

    // Renders one field the way the form renders any other — label, help
    // text and its own error. A row's screen has the width for all three,
    // which is the point of having one.
    renderField: (field: AppField, index: number) => React.ReactNode;
    excludeName?: string;

    // The heading over the row's actions, from its grid container.
    actionsLabel?: string;
};

/**
 * One row of a grid, edited on its own. The cards it came from only summarize
 * each row; here a single row has the whole width, so the fields keep their
 * labels, their help text and room for a server's error message.
 *
 * Nothing is saved or submitted from here. The fields write to the same form
 * values the cards read, so going back shows the cards with what was typed
 * already in them, and the dialog is still submitted as a whole. The header's
 * back and Done buttons both return to the cards.
 */
const AppsFormRowDetail = ({row, renderField, excludeName, actionsLabel}: Props) => {
    // An unnamed section is kept: its own fields are named, and this view is
    // the only place they can be edited.
    const {fields, actions} = useMemo(() => {
        const visible = (row.collapsible_config?.fields || []).filter((f) => {
            if (!f.name) {
                return f.type === AppFieldTypes.COLLAPSIBLE;
            }
            return f.name !== excludeName;
        });
        return {
            fields: visible.filter((f) => f.type !== AppFieldTypes.ACTION_BUTTON),
            actions: visible.filter((f) => f.type === AppFieldTypes.ACTION_BUTTON),
        };
    }, [row, excludeName]);

    return (
        <View testID={`apps_form_row_detail.${row.name}`}>
            {fields.map((f, index) => renderField(f, index))}
            {actions.length > 0 && (
                <AppsFormRowActions
                    actions={actions}
                    label={actionsLabel}
                />
            )}
        </View>
    );
};

export default AppsFormRowDetail;
