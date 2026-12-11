// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useCallback, useEffect, useMemo, useState} from 'react';
import {defineMessages} from 'react-intl';

import {isPropertyValueSet, pruneStaleAttributeValues, type ChannelAttributeField} from '@utils/channel_attributes';

import type {ChannelAttributeValueInput} from '@actions/remote/channel_attributes';
import type {ChannelAttributeFormValues} from '@components/channel_attribute_form';

export const requiredChannelAttributeMessages = defineMessages({
    missingRequired: {
        id: 'channel_attributes.transition.missing_required',
        defaultMessage: 'This channel is missing a required attribute. Check the channel attributes and try again.',
    },
    unsupportedRequired: {
        id: 'channel_attributes.transition.unsupported_required',
        defaultMessage: 'A required channel attribute can\'t be set from this device yet. Use a computer to finish this change.',
    },
    flaggedNotice: {
        id: 'channel_attributes.transition.flagged_notice',
        defaultMessage: 'You can\'t set some required attributes on this channel. Channel admins who can set them will be notified after you unarchive it.',
    },
});

const EMPTY_VALUES: ChannelAttributeFormValues = {};

/**
 * Form state for the required attributes a channel change asks for, with the same
 * semantics as the create screen: clearing a value removes its key, and picks whose
 * field or option disappeared are dropped.
 */
export function useRequiredChannelAttributeValues(fields: ChannelAttributeField[]) {
    const [rawValues, setRawValues] = useState<ChannelAttributeFormValues>(EMPTY_VALUES);

    // Fields or options can be removed while the form is open; drop stale picks or the server rejects them.
    useEffect(() => {
        setRawValues((current) => pruneStaleAttributeValues(fields, current));
    }, [fields]);

    // Also pruned synchronously: a sheet opened before an option update can submit a stale pick after the effect runs.
    const values = useMemo(() => pruneStaleAttributeValues(fields, rawValues), [fields, rawValues]);

    const onChange = useCallback((fieldId: string, value: ChannelAttributeValueInput) => {
        setRawValues((current) => {
            if (!isPropertyValueSet(value)) {
                if (!(fieldId in current)) {
                    return current;
                }
                const next = {...current};
                delete next[fieldId];
                return next;
            }
            return {...current, [fieldId]: value as string | string[]};
        });
    }, []);

    const allSet = fields.every((field) => isPropertyValueSet(values[field.id]));

    const propertyValues = useMemo<PropertyValuePatchItem[]>(() => fields.
        filter((field) => isPropertyValueSet(values[field.id])).
        map((field) => ({field_id: field.id, value: values[field.id]})), [fields, values]);

    return {values, onChange, allSet, propertyValues};
}
