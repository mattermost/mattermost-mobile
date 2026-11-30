// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo} from 'react';
import {View} from 'react-native';

type Props = {

    // The row being edited: a collapsible whose children are its cells.
    row: AppField;

    // Renders one leaf field the way the form renders any other — label, help
    // text and its own error. A row's screen has the width for all three,
    // which is the point of having one.
    renderField: (field: AppField) => React.ReactNode;
    excludeName?: string;
};

/**
 * One row of a grid, edited on its own. The table it came from is for reading:
 * it shows every row at once but gives each field a fraction of a narrow
 * screen. Here a single row has the whole width, so the fields keep their
 * labels, their help text and room for a server's error message, and the
 * keyboard only ever has to make way for one of them.
 *
 * Nothing is saved or submitted from here. The fields write to the same form
 * values the table reads, so going back simply shows the table with what was
 * typed already in it, and the dialog is still submitted as a whole. The
 * header's back and Done buttons both return to the table.
 */
const AppsFormRowDetail = ({row, renderField, excludeName}: Props) => {
    const fields = useMemo(
        () => (row.collapsible_config?.fields || []).filter((f) => f.name && f.name !== excludeName),
        [row, excludeName],
    );

    return (
        <View testID={`apps_form_row_detail.${row.name}`}>
            {fields.map((f) => renderField(f))}
        </View>
    );
};

export default AppsFormRowDetail;
