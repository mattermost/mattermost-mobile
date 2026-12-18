// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {defineMessages} from 'react-intl';
import {useWindowDimensions, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {setChannelAttributeValue, type ChannelAttributeValueInput} from '@actions/remote/channel_attributes';
import ChannelAttributeEditor from '@components/channel_attribute_editor';
import {getChannelAttributeEditorSnapPoints} from '@components/channel_attribute_editor/utils';
import FormattedText from '@components/formatted_text';
import {Screens} from '@constants';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {useIsTablet} from '@hooks/device';
import useDidMount from '@hooks/did_mount';
import {bottomSheet} from '@screens/navigation';
import {NavigationStore} from '@store/navigation_store';
import {
    canEditAttributeField,
    getAttributeEditability,
    getEmptyPropertyValue,
    getPropertyFieldChangePolicy,
    isPropertyFieldRequired,
    isPropertyValueSet,
    reachableOptions,
    type AttributeEditability,
    type ChannelAttributePermissions,
    type ResolvedChannelAttribute,
} from '@utils/channel_attributes';
import {logDebug} from '@utils/log';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

import AttributeRow from './attribute_row';

function isAttributeEditable(attribute: ResolvedChannelAttribute, permissions: ChannelAttributePermissions): boolean {
    return getAttributeEditability(attribute.field, attribute.rawValue, canEditAttributeField(attribute.field, permissions)).editable;
}

/**
 * Policy locks are always explained. Other locks only when some row is editable: by default
 * every row is denied to ordinary members, who would otherwise see a notice under each one.
 */
function shouldShowLockReason(editability: AttributeEditability, anyRowEditable: boolean): boolean {
    if (editability.editable) {
        return false;
    }

    switch (editability.reason) {
        case 'never':
        case 'raise_only':
        case 'lower_only':
            return true;
        default:
            return anyRowEditable;
    }
}

const messages = defineMessages({
    heading: {
        id: 'channel_attributes.info.heading',
        defaultMessage: 'Channel Attributes',
    },
});

// Mirrors the Extra block's stacked-heading treatment, which is the existing
// pattern for a non-option section inside Channel Info.
const getStyleSheet = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        marginTop: 16,
        marginBottom: 4,
    },
    heading: {
        color: changeOpacity(theme.centerChannelColor, 0.56),
        marginBottom: 8,
        ...typography('Body', 75),
    },
}));

// Channel Info is still sliding in when a focused editor is asked for, and a sheet
// pushed mid-transition can be dropped. The native transition isn't tracked by
// InteractionManager, so wait it out like the navigation helpers do.
const FOCUS_EDITOR_DELAY = 500;

// How long Channel Info waits for the focused field to become editable. Past it the
// user has moved on, and a sheet opening on its own would land on whatever they do next.
const FOCUS_WAIT_LIMIT = 5000;

type Props = {
    channelId: string;
    attributes: ResolvedChannelAttribute[];
    permissions: ChannelAttributePermissions;

    // Required fields the viewer can set that still have no value; the same set the channel notice uses.
    missingFieldIds: Set<string>;

    // Opens this field's editor once, as soon as Channel Info has settled.
    focusFieldId?: string;
};

type ValidatedSubmission = {
    valid: boolean;
    value: string | string[];
};

function validateSubmission(attribute: ResolvedChannelAttribute, value: ChannelAttributeValueInput): ValidatedSubmission {
    const {field, rawValue} = attribute;
    const isClear = !isPropertyValueSet(value);
    if (isClear) {
        const clearable = !isPropertyFieldRequired(field) &&
            (!isPropertyValueSet(rawValue) || getPropertyFieldChangePolicy(field) === 'any');
        return {valid: clearable, value: getEmptyPropertyValue(field.type)};
    }

    if (field.type === 'text') {
        return {valid: typeof value === 'string', value: value ?? ''};
    }

    const reachableIds = new Set(reachableOptions(field, rawValue).map((option) => option.id));
    if (field.type === 'multiselect' && Array.isArray(value)) {
        const filtered = value.filter((id) => reachableIds.has(id));
        return {
            valid: !isPropertyFieldRequired(field) || filtered.length > 0,
            value: filtered,
        };
    }

    return {
        valid: typeof value === 'string' && reachableIds.has(value),
        value: value ?? '',
    };
}

/**
 * The CHANNEL ATTRIBUTES block in Channel Info.
 *
 * A required attribute with no value is listed rather than omitted: that empty
 * row tells an administrator the channel is incomplete. When the viewer can set
 * it, the row is red with "Select a value" or "Enter a value", like the webapp;
 * otherwise it reads "Not set". Optional unset attributes are not listed at all — on the webapp
 * they are reached through Add attribute, which is a later story.
 *
 * Failed saves are reported here, beside the row; the editor sheet has no error surface.
 */
const ChannelInfoAttributes = ({channelId, attributes, permissions, missingFieldIds, focusFieldId}: Props) => {
    const theme = useTheme();
    const styles = getStyleSheet(theme);
    const serverUrl = useServerUrl();
    const {bottom} = useSafeAreaInsets();
    const isTablet = useIsTablet();
    const {height: windowHeight} = useWindowDimensions();

    const [failedFieldIds, setFailedFieldIds] = useState<Set<string>>(() => new Set());

    // visitToken drops every in-flight result on a channel switch; saveSequence drops a field's
    // superseded result without touching other fields.
    const visitToken = useRef(0);
    const saveSequence = useRef<Map<string, number>>(new Map());
    const isMounted = useRef(true);

    // Chained per field so the server applies writes in submit order.
    const pendingWrites = useRef<Map<string, Promise<unknown>>>(new Map());

    const focusHandled = useRef(false);
    const focusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const focusDeadline = useRef(Date.now() + FOCUS_WAIT_LIMIT);

    useDidMount(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
            clearTimeout(focusTimer.current);
        };
    });

    // Layout effect so the token moves in the same commit as the refs below; queued saves check it.
    useLayoutEffect(() => {
        visitToken.current += 1;
        saveSequence.current = new Map();
        pendingWrites.current = new Map();
        setFailedFieldIds(new Set());
    }, [channelId]);

    // A reused Channel Info route gets new params. A request carried over to another
    // channel was made for the old one, so it is dropped; a new field starts a fresh one.
    const focusRequest = useRef({channelId, focusFieldId});
    useLayoutEffect(() => {
        const previous = focusRequest.current;
        if (previous.channelId === channelId && previous.focusFieldId === focusFieldId) {
            return;
        }
        focusRequest.current = {channelId, focusFieldId};
        clearTimeout(focusTimer.current);
        if (previous.focusFieldId === focusFieldId) {
            focusHandled.current = true;
            return;
        }
        focusHandled.current = false;
        focusDeadline.current = Date.now() + FOCUS_WAIT_LIMIT;
    }, [channelId, focusFieldId]);

    const byFieldId = useMemo(() => {
        const map = new Map<string, ResolvedChannelAttribute>();
        for (const attribute of attributes) {
            map.set(attribute.field.id, attribute);
        }
        return map;
    }, [attributes]);
    const byFieldIdRef = useRef(byFieldId);
    const permissionsRef = useRef(permissions);

    useLayoutEffect(() => {
        byFieldIdRef.current = byFieldId;
        permissionsRef.current = permissions;
    }, [byFieldId, permissions]);

    const rows = useMemo(() => attributes.map((attribute) => ({
        attribute,
        editability: getAttributeEditability(
            attribute.field,
            attribute.rawValue,
            canEditAttributeField(attribute.field, permissions),
        ),
    })), [attributes, permissions]);

    const anyRowEditable = rows.some(({editability}) => editability.editable);

    const handleSubmit = useCallback(async (fieldId: string, value: ChannelAttributeValueInput) => {
        const token = visitToken.current;
        const sequence = (saveSequence.current.get(fieldId) ?? 0) + 1;
        saveSequence.current.set(fieldId, sequence);

        setFailedFieldIds((current) => {
            if (!current.has(fieldId)) {
                return current;
            }
            const next = new Set(current);
            next.delete(fieldId);
            return next;
        });

        const previousWrite = pendingWrites.current.get(fieldId) ?? Promise.resolve();
        const thisWrite = previousWrite.then(async () => {
            // A channel switch doesn't cancel a queued chain; don't write the new channel's data to the old one.
            if (token !== visitToken.current) {
                logDebug('handleSubmit', 'skipped stale submit; channel changed', channelId, fieldId);
                return {error: 'channel changed'};
            }

            // Re-read at request time: a websocket may have changed the field, value or permissions.
            const current = byFieldIdRef.current.get(fieldId);
            if (!current || !isAttributeEditable(current, permissionsRef.current)) {
                logDebug('handleSubmit', 'skipped stale submit; attribute is no longer editable', channelId, fieldId);
                return {error: 'attribute is no longer editable'};
            }

            const validated = validateSubmission(current, value);
            if (!validated.valid) {
                logDebug('handleSubmit', 'skipped stale submit; value is no longer valid', channelId, fieldId);
                return {error: 'attribute value is no longer valid'};
            }

            return setChannelAttributeValue(serverUrl, channelId, fieldId, validated.value);
        });
        pendingWrites.current.set(fieldId, thisWrite);

        const {error} = await thisWrite;

        if (!isMounted.current || token !== visitToken.current || saveSequence.current.get(fieldId) !== sequence) {
            return;
        }

        if (error) {
            setFailedFieldIds((prev) => new Set(prev).add(fieldId));
        }
    }, [channelId, serverUrl]);

    const handleRowPress = useCallback((fieldId: string) => {
        const attribute = byFieldId.get(fieldId);
        if (!attribute) {
            logDebug('handleRowPress', 'no resolved attribute for fieldId', fieldId);
            return;
        }

        const {field, rawValue} = attribute;

        // The server refuses a clear on a required field, or under a directional policy once set.
        const clearable = !isPropertyFieldRequired(field) && (getPropertyFieldChangePolicy(field) === 'any' || !isPropertyValueSet(rawValue));

        const renderContent = () => (
            <ChannelAttributeEditor
                attribute={attribute}
                clearable={clearable}
                onSubmit={handleSubmit}
            />
        );

        const totalRows = field.type === 'text' ? 1 : reachableOptions(field, rawValue).length + (clearable ? 1 : 0);
        const snapPoints = getChannelAttributeEditorSnapPoints({totalRows, fieldType: field.type, bottomInset: bottom, isTablet, windowHeight});

        bottomSheet(renderContent, snapPoints, undefined, 'interactive');
    }, [bottom, byFieldId, handleSubmit, isTablet, windowHeight]);

    const handleRowPressRef = useRef(handleRowPress);
    useLayoutEffect(() => {
        handleRowPressRef.current = handleRowPress;
    }, [handleRowPress]);

    // Opened once: websocket updates and re-renders must not reopen the editor. Until the
    // row shows up as editable it keeps checking, as the field or the permissions that make
    // it editable may arrive after Channel Info opens, but only for FOCUS_WAIT_LIMIT.
    useEffect(() => {
        if (!focusFieldId || focusHandled.current) {
            return;
        }

        if (Date.now() > focusDeadline.current) {
            focusHandled.current = true;
            logDebug('ChannelInfoAttributes', 'stopped waiting for the focused attribute to become editable', focusFieldId);
            return;
        }

        const row = rows.find(({attribute}) => attribute.field.id === focusFieldId);
        if (!row?.editability.editable) {
            logDebug('ChannelInfoAttributes', 'focused attribute is not listed or not editable yet', focusFieldId);
            return;
        }

        focusHandled.current = true;
        focusTimer.current = setTimeout(() => {
            // The user may have pushed a screen or opened a sheet during the delay.
            if (NavigationStore.getVisibleScreen() !== Screens.CHANNEL_INFO) {
                logDebug('ChannelInfoAttributes', 'Channel Info is no longer in front; not opening the focused editor', focusFieldId);
                return;
            }

            // Re-read at fire time: a websocket may have locked the field during the delay.
            // A later update may unlock it again, so let the effect retry within the wait limit.
            const current = byFieldIdRef.current.get(focusFieldId);
            if (!current || !isAttributeEditable(current, permissionsRef.current)) {
                focusHandled.current = false;
                logDebug('ChannelInfoAttributes', 'focused attribute is no longer editable', focusFieldId);
                return;
            }
            handleRowPressRef.current(focusFieldId);
        }, FOCUS_EDITOR_DELAY);
    }, [focusFieldId, rows]);

    // Returning null here rather than having the parent gate on it: the list is
    // only known by subscribing to it, and Channel Info doing that itself would
    // mean a second subscription to the same query.
    if (attributes.length === 0) {
        return null;
    }

    return (
        <View
            style={styles.container}
            testID='channel_info.attributes'
        >
            <FormattedText
                {...messages.heading}
                style={styles.heading}
            />

            {rows.map(({attribute, editability}) => (
                <AttributeRow
                    key={attribute.field.id}
                    attribute={attribute}
                    editability={editability}
                    showLockReason={shouldShowLockReason(editability, anyRowEditable)}
                    missing={editability.editable && !attribute.displayValue && missingFieldIds.has(attribute.field.id)}
                    failed={failedFieldIds.has(attribute.field.id)}
                    onPress={handleRowPress}
                />
            ))}
        </View>
    );
};

// Memoized because Channel Info holds many unrelated subscriptions, and
// withObservables re-renders on every parent render in steady state.
export default React.memo(ChannelInfoAttributes);
