// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// DeletePropertyValue broadcasts the deleted row with no id and no delete_at
// (server/channels/app/property_value.go:433-454). Every stored row has an id.
export const isPropertyValueTombstone = (value: PropertyValue<unknown>) => !value.id;

// PropertyValueBroadcaster replaces a value the receiver may not read with this marker.
export const isWithheldPropertyValue = (value: PropertyValue<unknown>) => {
    const v = value.value as {withheld?: unknown} | null;
    return typeof v === 'object' && v !== null && !Array.isArray(v) && v.withheld === true;
};
