// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {General} from '@constants';
import {
    DISPLAY_BANNER_BOTTOM,
    DISPLAY_BANNER_TOP,
    OPTION_BACKED_FIELD_TYPES,
    PROPERTY_SYNC_SOURCE_ATTRS,
    SERVER_EDITOR_FIELD_TYPES,
    SIGNATURE_SEPARATOR,
} from '@constants/channel_attributes';
import {CLASSIFICATIONS_FIELD_NAME} from '@constants/classification';

import type {PropertyFieldModel, PropertyValueModel} from '@database/models/server';

// Minimal structural shapes that both the WatermelonDB models and plain API
// payloads satisfy, so the same pure helpers serve the observers and the tests.
// Selection by group, object_type and delete_at happens in the scoped queries in
// @queries/servers/properties; these helpers only project what was selected.
export type ChannelAttributeField = Pick<PropertyFieldModel, 'id' | 'name' | 'type' | 'attrs' | 'permissionValues'>;
export type ChannelAttributeValue = Pick<PropertyValueModel, 'fieldId' | 'value'>;

export type ResolvedChannelAttribute = {
    field: ChannelAttributeField;

    // The channel's raw stored value, absent when the attribute is unset.
    rawValue?: unknown;

    // Resolved option for select-shaped fields. Absent for text fields, and for
    // a stored option id that no longer exists on the field.
    option?: PropertyFieldOption;

    // Display string, empty when the attribute is unset. For a multi-valued
    // attribute this is every value joined, kept for surfaces that render plain
    // text (the banner).
    displayValue: string;

    // One entry per underlying value, in order, each with its own resolved
    // color when the field is options-bearing. A single-valued attribute has
    // one entry; an unset attribute has none. Chip-rendering surfaces should
    // render one chip per entry instead of collapsing to displayValue, so a
    // multiselect or graph attribute shows each value as its own chip.
    displayValues: Array<{value: string; color?: string}>;

    // Option ids that no longer resolve on an options-bearing field.
    unresolvedOptionIds?: string[];
};

// Shown to the user, not hidden: a row that ignores taps reads as broken.
export type AttributeLockReason = 'never' | 'raise_only' | 'lower_only' | 'permission' | 'unsupported_type';

export type AttributeEditability =
    | {editable: true}
    | {editable: false; reason: AttributeLockReason};

// What a field's permission_values tier requires beyond the channel-level gate.
export type AttributeTierGate = 'never' | 'channel_only' | 'manage_channel_roles' | 'manage_system';

export type ChannelAttributePermissions = {
    canManageChannelProperties: boolean;
    canManageChannelRoles: boolean;
    canManageSystem: boolean;
};

export type ChannelAttributeBannerState = {
    hasBanner: boolean;
    banner: ChannelBannerInfo | undefined;

    // The channel's own banner_info text with its template resolved, for when
    // no designated attribute produces a banner and the native one shows.
    nativeText?: string;
};

const NO_BANNER: ChannelAttributeBannerState = {hasBanner: false, banner: undefined};

const EMPTY_RESOLVED: ResolvedChannelAttribute[] = [];

const EMPTY_FIELDS: ChannelAttributeField[] = [];

const EMPTY_OPTIONS: PropertyFieldOption[] = [];

const EDITABLE: AttributeEditability = {editable: true};

const EDITABLE_FIELD_TYPES = new Set<string>(['text', 'select', 'multiselect', 'rank']);

// Ranks a field for display. Absent sort_order sorts last rather than first, so
// an unconfigured field never jumps ahead of a configured one.
const NO_SORT_ORDER = Number.MAX_SAFE_INTEGER;

const DEFAULT_BANNER_COLOR = '#DDDDDD';

function getFieldOptions(field: ChannelAttributeField): PropertyFieldOption[] {
    return field.attrs?.options ?? [];
}

/**
 * Whether a stored value counts as set. Null, an empty string, and an empty
 * list all count as unset.
 */
export function isPropertyValueSet(raw: unknown): boolean {
    if (raw === null || raw === undefined || raw === '') {
        return false;
    }
    return !(Array.isArray(raw) && raw.length === 0);
}

/**
 * Never null: the iOS bridge drops null-valued keys, so the server gets an item
 * with no value and rejects it. The server reads "" and [] as unset.
 */
export function getEmptyPropertyValue(fieldType: string): string | string[] {
    return fieldType === 'multiselect' || fieldType === 'multiuser' ? [] : '';
}

/**
 * Drops create-form draft values whose field or option was removed after it was
 * picked, so Create does not send ids the server rejects. Returns the same object
 * when nothing changed.
 */
export function pruneStaleAttributeValues(
    fields: ChannelAttributeField[],
    values: Record<string, string | string[]>,
): Record<string, string | string[]> {
    const fieldById = new Map(fields.map((field) => [field.id, field]));
    let changed = false;
    const next: Record<string, string | string[]> = {};

    for (const [fieldId, value] of Object.entries(values)) {
        const field = fieldById.get(fieldId);
        if (!field || !OPTION_BACKED_FIELD_TYPES.has(field.type)) {
            if (field) {
                next[fieldId] = value;
            } else {
                changed = true;
            }
            continue;
        }

        const validIds = new Set(getFieldOptions(field).map((option) => option.id));
        let kept: string | string[] | undefined;
        if (Array.isArray(value)) {
            kept = value.filter((id) => validIds.has(id));
        } else if (validIds.has(value)) {
            kept = value;
        }

        if (kept === undefined || (Array.isArray(kept) && kept.length === 0)) {
            changed = true;
            continue;
        }
        if (Array.isArray(kept) && kept.length !== value.length) {
            changed = true;
        }
        next[fieldId] = kept;
    }

    return changed ? next : values;
}

/**
 * Anything non-boolean predates the server-side validation of this key, so it
 * reads as not required rather than being guessed at.
 */
export function isPropertyFieldRequired(field: ChannelAttributeField): boolean {
    return field.attrs?.required === true;
}

/**
 * display_name is the admin-facing override; name is the CEL-safe slug fallback.
 *
 * The server does not copy display_name onto a linked channel field, so in
 * practice this returns the machine name for channel attributes.
 */
export function getPropertyFieldLabel(field: ChannelAttributeField): string {
    const displayName = field.attrs?.display_name;
    return displayName || field.name;
}

/**
 * change_policy wins when present. An explicit editable=false reads as "never"
 * so fields written before the key keep their behaviour. Anything unrecognised
 * falls back to the permissive default.
 */
export function getPropertyFieldChangePolicy(field: ChannelAttributeField): PropertyChangePolicy {
    const policy = field.attrs?.change_policy;
    if (policy === 'never' || policy === 'raise_only' || policy === 'lower_only' || policy === 'any') {
        return policy;
    }
    if (field.attrs?.editable === false) {
        return 'never';
    }
    return 'any';
}

/**
 * The server normalises rank fields to a contiguous 1..N, so the positional
 * fallback only covers option lists cached before that ran.
 */
export function getOptionRank(field: ChannelAttributeField, optionId: string): number | undefined {
    const options = getFieldOptions(field);
    const index = options.findIndex((option) => option.id === optionId);
    if (index < 0) {
        return undefined;
    }
    const {rank} = options[index];
    return typeof rank === 'number' ? rank : index + 1;
}

/**
 * Whether the field's change policy permits moving from its current value to the
 * given option. Higher rank is higher, matching the server.
 *
 * An unset value may move anywhere: the policy governs changes, not the first
 * write, so a required-and-locked attribute whose creation-time write failed
 * stays fillable. A rank that cannot be resolved on either side fails closed —
 * an unresolvable comparison on a marking must not read as permitted.
 */
export function canMoveToOption(field: ChannelAttributeField, currentValue: unknown, optionId: string): boolean {
    if (!isPropertyValueSet(currentValue)) {
        return true;
    }

    const policy = getPropertyFieldChangePolicy(field);
    if (policy === 'any') {
        return true;
    }
    if (policy === 'never') {
        return false;
    }

    const currentId = typeof currentValue === 'string' ? currentValue : undefined;
    if (!currentId) {
        return false;
    }

    const currentRank = getOptionRank(field, currentId);
    const nextRank = getOptionRank(field, optionId);
    if (currentRank === undefined || nextRank === undefined) {
        return false;
    }

    return policy === 'raise_only' ? nextRank > currentRank : nextRank < currentRank;
}

export function reachableOptions(field: ChannelAttributeField, currentValue: unknown): PropertyFieldOption[] {
    const options = getFieldOptions(field);
    if (options.length === 0) {
        return EMPTY_OPTIONS;
    }

    const reachable = options.filter((option) => canMoveToOption(field, currentValue, option.id));
    return reachable.length === options.length ? options : reachable;
}

export function hasAttributeEditor(field: ChannelAttributeField): boolean {
    return EDITABLE_FIELD_TYPES.has(field.type);
}

/**
 * An absent or unrecognised tier reads as `never`, matching the server, which
 * refuses a nil tier.
 */
export function attributeTierGate(field: ChannelAttributeField): AttributeTierGate {
    switch (field.permissionValues) {
        case 'sysadmin':
            return 'manage_system';
        case 'admin':
            return 'manage_channel_roles';
        case 'member':
            return 'channel_only';
        default:
            return 'never';
    }
}

/**
 * Mirrors the server's CanSetChannelAttributeOnPendingChannel. The creator is
 * saved as channel admin, which satisfies `admin`, `member` and `creator`, and
 * `everyone` needs nothing, so only `sysadmin` needs more; an unknown tier fails closed.
 * Servers without that rule refuse `creator` and `everyone` values on create.
 */
export function canSetChannelAttributeOnCreate(field: ChannelAttributeField, canManageSystem: boolean, pendingChannelRulesSupported: boolean): boolean {
    switch (field.permissionValues) {
        case 'everyone':
        case 'creator':
            return pendingChannelRulesSupported;
        case 'member':
        case 'admin':
            return true;
        case 'sysadmin':
            return canManageSystem;
        default:
            return false;
    }
}

/**
 * Values of a source-managed field are written by the integration that owns them,
 * so the server refuses every session write before permission_values is read.
 */
export function isChannelAttributeSourceManaged(field: ChannelAttributeField): boolean {
    const attrs = field.attrs;
    if (!attrs) {
        return false;
    }
    if (attrs.protected === true) {
        return true;
    }
    if (Array.isArray(attrs.owners) && attrs.owners.length > 0) {
        return true;
    }
    return PROPERTY_SYNC_SOURCE_ATTRS.some((key) => {
        const source = attrs[key];
        return typeof source === 'string' && source !== '';
    });
}

export type ExistingChannelAttributeSetter = {
    canManageSystem: boolean;
    canManageChannelRoles: boolean;
    canReadChannel: boolean;
    isChannelCreator: boolean;
};

/**
 * Mirrors the server's write decision on an existing channel:
 *
 *   source-managed  -> nobody
 *   none            -> nobody
 *   sysadmin        -> manage_system
 *   admin or empty  -> manage_system or manage_channel_roles
 *   creator         -> as admin, or the channel's creator
 *   member          -> manage_system or read_channel
 *   everyone        -> anyone
 *
 * An unknown tier fails closed.
 */
export function canSetChannelAttributeOnExistingChannel(field: ChannelAttributeField, setter: ExistingChannelAttributeSetter): boolean {
    if (isChannelAttributeSourceManaged(field)) {
        return false;
    }

    const {canManageSystem, canManageChannelRoles, canReadChannel, isChannelCreator} = setter;
    switch (String(field.permissionValues ?? '')) {
        case 'sysadmin':
            return canManageSystem;
        case 'admin':
        case '':
            return canManageSystem || canManageChannelRoles;
        case 'creator':
            return canManageSystem || canManageChannelRoles || isChannelCreator;
        case 'member':
            return canManageSystem || canReadChannel;
        case 'everyone':
            return true;
        default:
            return false;
    }
}

export type RequiredAttributesToAsk = {

    // Asked on this device, in display order.
    fields: ChannelAttributeField[];

    // A settable required field has a server editor but no mobile one.
    blocked: boolean;

    // A missing required field the person can't set; the server skips it and notifies channel admins.
    flagged: boolean;
};

export const EMPTY_TO_ASK: RequiredAttributesToAsk = {fields: [], blocked: false, flagged: false};

/**
 * Which missing required values a privacy change or unarchive must collect first.
 *
 * Value-read restrictions (masking) aren't visible to mobile, so a masked field
 * may be asked for while the server skips it. The server stays authoritative and
 * its refusal is mapped; the webapp has the same gap.
 */
export function getRequiredAttributesToAskForChannel(
    fields: ChannelAttributeField[],
    values: ChannelAttributeValue[],
    setter: ExistingChannelAttributeSetter,
    {requiredEnforced, classificationAvailable}: ExistingChannelAttributeFlags,
): RequiredAttributesToAsk {
    if (!requiredEnforced) {
        return EMPTY_TO_ASK;
    }

    const valueByFieldId = new Map(values.map((value) => [value.fieldId, value.value]));
    const asked: ChannelAttributeField[] = [];
    let blocked = false;
    let flagged = false;

    for (const field of fields) {
        // Types without a server editor (date, user) are always skipped by the server.
        if (!isPropertyFieldRequired(field) || isPropertyValueSet(valueByFieldId.get(field.id)) || !SERVER_EDITOR_FIELD_TYPES.has(field.type)) {
            continue;
        }

        // The server doesn't require a field whose own feature is off (classification behind its flag).
        if (!isFieldAvailable(field, classificationAvailable)) {
            continue;
        }

        if (!canSetChannelAttributeOnExistingChannel(field, setter)) {
            flagged = true;
        } else if (hasAttributeEditor(field)) {
            asked.push(field);
        } else {
            blocked = true;
        }
    }

    if (!asked.length && !blocked && !flagged) {
        return EMPTY_TO_ASK;
    }

    return {fields: asked.sort(compareChannelAttributeFields), blocked, flagged};
}

// Snapshot; see resolvedAttributesSignature.
export function requiredAttributesToAskSignature(result: RequiredAttributesToAsk): string {
    return [
        creatableFieldsSignature(result.fields),
        result.blocked ? '1' : '0',
        result.flagged ? '1' : '0',
    ].join(SIGNATURE_SEPARATOR);
}

const NO_FIXABLE_FIELDS: ChannelAttributeField[] = [];

/**
 * The missing required values a channel admin can fix from this device, as the
 * webapp's missing-values indicators show them: only to system admins and holders
 * of manage_channel_roles, only on active public or private channels. A field must
 * also pass Channel Info's own edit check, which "Add values" and the header
 * placeholders open; otherwise they would lead to a screen with nothing to edit.
 */
export function getFixableMissingAttributes(
    toAsk: RequiredAttributesToAsk,
    channel: {deleteAt: number; type: string} | undefined,
    isAttributeAdmin: boolean,
    permissions: ChannelAttributePermissions,
): ChannelAttributeField[] {
    if (!isAttributeAdmin || !channel || channel.deleteAt !== 0) {
        return NO_FIXABLE_FIELDS;
    }
    if (channel.type !== General.OPEN_CHANNEL && channel.type !== General.PRIVATE_CHANNEL) {
        return NO_FIXABLE_FIELDS;
    }
    const fixable = toAsk.fields.filter((field) => canEditAttributeField(field, permissions));
    return fixable.length ? fixable : NO_FIXABLE_FIELDS;
}

export type ExistingChannelAttributeFlags = {
    requiredEnforced: boolean;
    classificationAvailable: boolean;
};

export type ChannelAttributeCreateFlags = ExistingChannelAttributeFlags & {
    pendingChannelRulesSupported: boolean;
};

function isClassificationField(field: ChannelAttributeField): boolean {
    return field.name === CLASSIFICATIONS_FIELD_NAME;
}

// The server refuses a classification value, and doesn't require one, while its feature flag is off.
function isFieldAvailable(field: ChannelAttributeField, classificationAvailable: boolean): boolean {
    return classificationAvailable || !isClassificationField(field);
}

function isOfferableOnCreate(field: ChannelAttributeField, canManageSystem: boolean, pendingChannelRulesSupported: boolean): boolean {
    return hasAttributeEditor(field) && canSetChannelAttributeOnCreate(field, canManageSystem, pendingChannelRulesSupported);
}

// A plain copy, never the WatermelonDB model with its attrs changed in place.
function asOptionalField(field: ChannelAttributeField): ChannelAttributeField {
    return {
        id: field.id,
        name: field.name,
        type: field.type,
        permissionValues: field.permissionValues,
        attrs: {...field.attrs, required: false},
    };
}

/**
 * With the required flag off the server enforces nothing, so only classification
 * is offered, as optional.
 */
export function getCreatableChannelAttributeFields(
    fields: ChannelAttributeField[],
    canManageSystem: boolean,
    {requiredEnforced, classificationAvailable, pendingChannelRulesSupported}: ChannelAttributeCreateFlags,
): ChannelAttributeField[] {
    const available = fields.filter((field) => isFieldAvailable(field, classificationAvailable) && isOfferableOnCreate(field, canManageSystem, pendingChannelRulesSupported));

    if (!requiredEnforced) {
        return available.filter(isClassificationField).map(asOptionalField);
    }

    return available.
        filter(isPropertyFieldRequired).
        sort(compareChannelAttributeFields);
}

/**
 * Which required values a group message conversion must collect first. The server
 * checks the GM as a pending channel with the converter as its admin, and unlike
 * create it skips source-managed fields and types it has no editor for. Nobody is
 * notified about a pending channel, so `flagged` is always false. Servers without
 * the pending-channel rules ignore conversion values, so nothing is asked there.
 */
export function getRequiredAttributesToAskForPendingChannel(
    fields: ChannelAttributeField[],
    canManageSystem: boolean,
    {requiredEnforced, classificationAvailable, pendingChannelRulesSupported}: ChannelAttributeCreateFlags,
): RequiredAttributesToAsk {
    if (!requiredEnforced || !pendingChannelRulesSupported) {
        return EMPTY_TO_ASK;
    }

    const asked: ChannelAttributeField[] = [];
    let blocked = false;

    for (const field of fields) {
        const settable = isPropertyFieldRequired(field) &&
            isFieldAvailable(field, classificationAvailable) &&
            SERVER_EDITOR_FIELD_TYPES.has(field.type) &&
            !isChannelAttributeSourceManaged(field) &&
            canSetChannelAttributeOnCreate(field, canManageSystem, pendingChannelRulesSupported);
        if (!settable) {
            continue;
        }

        if (hasAttributeEditor(field)) {
            asked.push(field);
        } else {
            blocked = true;
        }
    }

    if (!asked.length && !blocked) {
        return EMPTY_TO_ASK;
    }

    return {fields: asked.sort(compareChannelAttributeFields), blocked, flagged: false};
}

/**
 * A required field the caller may set but mobile has no editor for. Unlike a
 * sysadmin-only field, the server still requires it, so creation would fail with a 400.
 */
export function hasCreationBlockingChannelAttribute(
    fields: ChannelAttributeField[],
    canManageSystem: boolean,
    {requiredEnforced, classificationAvailable, pendingChannelRulesSupported}: ChannelAttributeCreateFlags,
): boolean {
    if (!requiredEnforced) {
        return false;
    }

    return fields.some((field) => isPropertyFieldRequired(field) &&
        isFieldAvailable(field, classificationAvailable) &&
        !hasAttributeEditor(field) &&
        canSetChannelAttributeOnCreate(field, canManageSystem, pendingChannelRulesSupported));
}

export function channelAttributePermissionsEqual(a: ChannelAttributePermissions, b: ChannelAttributePermissions): boolean {
    return a.canManageChannelProperties === b.canManageChannelProperties &&
        a.canManageChannelRoles === b.canManageChannelRoles &&
        a.canManageSystem === b.canManageSystem;
}

export function canEditAttributeField(field: ChannelAttributeField, permissions: ChannelAttributePermissions): boolean {
    if (!permissions.canManageChannelProperties) {
        return false;
    }

    switch (attributeTierGate(field)) {
        case 'channel_only':
            return true;
        case 'manage_channel_roles':
            return permissions.canManageChannelRoles;
        case 'manage_system':
            return permissions.canManageSystem;
        default:
            return false;
    }
}

/**
 * Reads the stored value, so an option id that no longer resolves still counts as
 * set. A policy only locks a set value; the server exempts the first write.
 */
export function getAttributeEditability(
    field: ChannelAttributeField,
    currentValue: unknown,
    hasPermission: boolean,
): AttributeEditability {
    if (!hasAttributeEditor(field)) {
        return {editable: false, reason: 'unsupported_type'};
    }

    // Policy before permission: the lock reason explains the row, not the viewer.
    if (isPropertyValueSet(currentValue)) {
        const policy = getPropertyFieldChangePolicy(field);

        if (policy === 'never') {
            return {editable: false, reason: 'never'};
        }

        // No reachable option means the server would refuse every change.
        if (policy !== 'any' && reachableOptions(field, currentValue).length === 0) {
            return {editable: false, reason: policy};
        }
    }

    if (!hasPermission) {
        return {editable: false, reason: 'permission'};
    }

    return EDITABLE;
}

/**
 * Orders fields for display: attrs.sort_order ascending, ties broken by name.
 *
 * The locale is pinned to 'en' deliberately. The default is the viewer's, which
 * would order equal-ranked chips differently per user, and chip order is
 * something people are told to read. Names are ASCII slugs, so this is total.
 *
 * Nothing writes sort_order today — the System Console has no control for it —
 * so in practice the name tie-break decides every comparison.
 */
export function compareChannelAttributeFields(a: ChannelAttributeField, b: ChannelAttributeField): number {
    const rankA = typeof a.attrs?.sort_order === 'number' ? a.attrs.sort_order : NO_SORT_ORDER;
    const rankB = typeof b.attrs?.sort_order === 'number' ? b.attrs.sort_order : NO_SORT_ORDER;
    if (rankA !== rankB) {
        return rankA - rankB;
    }
    return a.name.localeCompare(b.name, 'en');
}

function resolveDisplayValue(field: ChannelAttributeField, raw: unknown): Pick<ResolvedChannelAttribute, 'option' | 'displayValue' | 'displayValues' | 'unresolvedOptionIds'> {
    if (!isPropertyValueSet(raw)) {
        return {displayValue: '', displayValues: []};
    }

    const options = getFieldOptions(field);
    const optionsBearing = OPTION_BACKED_FIELD_TYPES.has(field.type);

    if (Array.isArray(raw)) {
        const unresolvedOptionIds: string[] = [];
        const displayValues = raw.map((id) => {
            const option = options.find((candidate) => candidate.id === id);
            if (option === undefined && optionsBearing) {
                unresolvedOptionIds.push(String(id));
            }
            return {value: option?.name ?? String(id), color: option?.color};
        });
        return {
            displayValue: displayValues.map((entry) => entry.value).join(', '),
            displayValues,
            unresolvedOptionIds: unresolvedOptionIds.length > 0 ? unresolvedOptionIds : undefined,
        };
    }

    if (typeof raw !== 'string') {
        const value = String(raw);
        return {displayValue: value, displayValues: [{value}]};
    }

    const option = options.find((candidate) => candidate.id === raw);
    if (option) {
        return {option, displayValue: option.name, displayValues: [{value: option.name, color: option.color}]};
    }

    // Text fields store the display string directly. A select field whose option
    // was deleted lands here too and renders the raw id, which is wrong but
    // visible — better than silently dropping a marking.
    return {
        displayValue: raw,
        displayValues: [{value: raw}],
        unresolvedOptionIds: optionsBearing ? [raw] : undefined,
    };
}

/**
 * Every channel attribute paired with this channel's value, in display order.
 *
 * Fields with no value are included with an empty displayValue, so each surface
 * decides whether to render them: the header omits them, Channel Info keeps the
 * required ones so an incomplete channel is visible.
 */
export function resolveChannelAttributes(
    fields: ChannelAttributeField[],
    values: ChannelAttributeValue[],
): ResolvedChannelAttribute[] {
    if (fields.length === 0) {
        return EMPTY_RESOLVED;
    }

    const valueByFieldId = new Map<string, unknown>();
    for (const value of values) {
        valueByFieldId.set(value.fieldId, value.value);
    }

    return [...fields].sort(compareChannelAttributeFields).map((field) => {
        const rawValue = valueByFieldId.get(field.id);
        return {field, rawValue, ...resolveDisplayValue(field, rawValue)};
    });
}

/**
 * The attributes designated for one display action, with a value to show.
 *
 * An attribute designated for display but unset is omitted: a chip with nothing
 * in it says nothing.
 */
export function selectAttributesForAction(
    attributes: ResolvedChannelAttribute[],
    action: PropertyFieldAction,
): ResolvedChannelAttribute[] {
    const selected = attributes.filter((attribute) => {
        if (!attribute.displayValue) {
            return false;
        }
        return hasAction(attribute.field, action);
    });
    return selected.length === 0 ? EMPTY_RESOLVED : selected;
}

/**
 * The fields designated for a display surface, whatever their value. The header's
 * "Set {label}" placeholders use it so a missing field shows only where its value would.
 */
export function selectFieldsForAction(
    fields: ChannelAttributeField[],
    action: PropertyFieldAction,
): ChannelAttributeField[] {
    const selected = fields.filter((field) => hasAction(field, action));
    return selected.length === 0 ? EMPTY_FIELDS : selected;
}

/**
 * Ignores display configuration, since Channel Info is the editing surface. Required
 * unset rows are checked per field: a custom role may edit a member-tier field
 * without manage_channel_roles.
 */
export function selectChannelInfoAttributes(
    attributes: ResolvedChannelAttribute[],
    permissions: ChannelAttributePermissions,
): ResolvedChannelAttribute[] {
    const listed = attributes.filter((attribute) => {
        if (isPropertyValueSet(attribute.rawValue)) {
            return true;
        }
        return isPropertyFieldRequired(attribute.field) && canEditAttributeField(attribute.field, permissions);
    });
    return listed.length === 0 ? EMPTY_RESOLVED : listed;
}

/**
 * What Channel Info's Add attribute offers: the optional attributes with no stored value
 * that this viewer could set. Required ones are already listed as rows, so they are left out,
 * and so are source-managed ones, since the server refuses every session write to them.
 */
export function selectAddableChannelAttributes(
    attributes: ResolvedChannelAttribute[],
    permissions: ChannelAttributePermissions,
): ResolvedChannelAttribute[] {
    const addable = attributes.filter(({field, rawValue}) => {
        if (isPropertyValueSet(rawValue) || isPropertyFieldRequired(field) || isChannelAttributeSourceManaged(field)) {
            return false;
        }
        return getAttributeEditability(field, rawValue, canEditAttributeField(field, permissions)).editable;
    });
    return addable.length === 0 ? EMPTY_RESOLVED : addable;
}

export type ChannelAttributeChipItem = {
    key: string;
    fieldId: string;
    label: string;
    value: string;
    color?: string;
    testID: string;
};

/**
 * Flattens every attribute's values into individual chip items, one per value,
 * so a caller can cap overflow by chip count rather than attribute count. An
 * attribute with a single value keeps the bare `{testIDPrefix}.{field.name}`
 * testID it has always used; an attribute with several values gets an index
 * suffix per chip so each one stays addressable.
 */
export function flattenChannelAttributesToChips(attributes: ResolvedChannelAttribute[], testIDPrefix: string): ChannelAttributeChipItem[] {
    return attributes.flatMap((attribute) => {
        const label = getPropertyFieldLabel(attribute.field);
        const multiValue = attribute.displayValues.length > 1;
        return attribute.displayValues.map((entry, index) => ({
            key: `${attribute.field.id}-${index}`,
            fieldId: attribute.field.id,
            label,
            value: entry.value,
            color: entry.color,
            testID: multiValue ? `${testIDPrefix}.${attribute.field.name}.${index}` : `${testIDPrefix}.${attribute.field.name}`,
        }));
    });
}

export type ChannelAttributeChipGroup = {
    fieldId: string;
    label: string;
    items: ChannelAttributeChipItem[];
};

/**
 * Groups chip items back by field, in order, so a caller can render one row
 * per field with every value of that field as its own chip.
 */
export function groupChannelAttributeChipsByField(items: ChannelAttributeChipItem[]): ChannelAttributeChipGroup[] {
    const groups: ChannelAttributeChipGroup[] = [];
    const byFieldId = new Map<string, ChannelAttributeChipGroup>();
    for (const item of items) {
        let group = byFieldId.get(item.fieldId);
        if (!group) {
            group = {fieldId: item.fieldId, label: item.label, items: []};
            byFieldId.set(item.fieldId, group);
            groups.push(group);
        }
        group.items.push(item);
    }
    return groups;
}

/**
 * Everything the downstream surfaces read, as one string per attribute.
 *
 * The configuration keys have to be in here, not just the rendered value: which
 * surface an attribute appears on is decided *after* this comparator runs, by
 * selectAttributesForAction and selectChannelInfoAttributes reading attrs.actions
 * and attrs.required.
 */
function renderSignature(attribute: ResolvedChannelAttribute): string {
    const {attrs} = attribute.field;
    const actions = Array.isArray(attrs?.actions) ? attrs.actions.join(',') : '';

    return [
        attribute.field.id,
        attribute.field.name,
        attribute.field.type,
        attribute.displayValue,

        // Two options can share a name and colour, so the display string alone misses a switch.
        JSON.stringify(attribute.rawValue ?? null),
        attribute.option?.color ?? '',

        // Multi-valued attributes carry per-value colors, never an option, so
        // an option color change only shows up here.
        attribute.displayValues.map((entry) => entry.color ?? '').join(','),
        attribute.unresolvedOptionIds?.join(',') ?? '',
        actions,
        attrs?.required === true ? '1' : '0',
        attrs?.display_name ?? '',
        typeof attrs?.sort_order === 'number' ? String(attrs.sort_order) : '',
        ...editorSignatureKeys(attribute.field),
    ].join('|');
}

// What the editor gates on and offers, so a policy, tier or option change reaches an open row.
function editorSignatureKeys(field: ChannelAttributeField): string[] {
    const {attrs} = field;

    return [
        attrs?.change_policy ?? '',
        attrs?.editable === false ? '0' : '1',
        typeof field.permissionValues === 'string' ? field.permissionValues : '',
        optionsSignature(field),
    ];
}

function optionsSignature(field: ChannelAttributeField): string {
    const {attrs} = field;
    return Array.isArray(attrs?.options) ? attrs.options.map((option) => [option.id, option.rank ?? '', option.color ?? '', option.name].join(SIGNATURE_SEPARATOR)).join(SIGNATURE_SEPARATOR) : '';
}

/**
 * Take this at emission time, not inside distinctUntilChanged: WatermelonDB updates
 * records in place and re-emits the same instance, so a comparator sees new attrs on both sides.
 */
export function resolvedAttributesSignature(attributes: ResolvedChannelAttribute[]): string {
    return attributes.map(renderSignature).join(SIGNATURE_SEPARATOR);
}

// Narrower than renderSignature: Channel Info ignores display actions, so toggling
// "show in header" must not re-render it.
function channelInfoSignature(attribute: ResolvedChannelAttribute): string {
    return [
        attribute.field.id,
        attribute.field.name,
        attribute.field.type,
        getPropertyFieldLabel(attribute.field),
        JSON.stringify(attribute.rawValue ?? null),
        attribute.displayValues.map((entry) => [entry.value, entry.color ?? ''].join(SIGNATURE_SEPARATOR)).join(SIGNATURE_SEPARATOR),
        attribute.unresolvedOptionIds?.join(',') ?? '',
        isPropertyFieldRequired(attribute.field) ? '1' : '0',
        ...editorSignatureKeys(attribute.field),
    ].join('|');
}

// Snapshot; see resolvedAttributesSignature.
export function channelInfoAttributesSignature(attributes: ResolvedChannelAttribute[]): string {
    return attributes.map(channelInfoSignature).join(SIGNATURE_SEPARATOR);
}

function creatableFieldSignature(field: ChannelAttributeField): string {
    return [
        field.id,
        field.name,
        field.type,
        field.permissionValues ?? '',
        isPropertyFieldRequired(field) ? '1' : '0',
        field.attrs?.display_name ?? '',
        typeof field.attrs?.sort_order === 'number' ? String(field.attrs.sort_order) : '',
        optionsSignature(field),

        // The header picks its placeholders by display action, so a change must re-emit.
        Array.isArray(field.attrs?.actions) ? field.attrs.actions.join(',') : '',
    ].join(SIGNATURE_SEPARATOR);
}

// Snapshot; see resolvedAttributesSignature.
export function creatableFieldsSignature(fields: ChannelAttributeField[]): string {
    return fields.map(creatableFieldSignature).join('|');
}

function hasAction(field: ChannelAttributeField, action: PropertyFieldAction): boolean {
    const {actions} = field.attrs ?? {};
    return Array.isArray(actions) && actions.includes(action);
}

function hasBannerAction(field: ChannelAttributeField): boolean {
    return hasAction(field, DISPLAY_BANNER_TOP) || hasAction(field, DISPLAY_BANNER_BOTTOM);
}

/**
 * Whether a field predates any display configuration.
 *
 * The distinction is load-bearing. The System Console writes attrs.actions on
 * every save, empty array included, because the server merges attrs and an
 * omitted key keeps its previous value. So `[]` means an administrator looked at
 * this attribute and ticked nothing — which has to mean no banner — while an
 * absent key means nobody has configured it yet. Testing `actions.length` rather
 * than `Array.isArray` would resurrect the banner every time Banner is unticked.
 */
function hasNoDisplayConfiguration(field: ChannelAttributeField): boolean {
    return !Array.isArray(field.attrs?.actions);
}

/**
 * Resolves one channel banner from every attribute designated for that surface,
 * following the same rules as the webapp.
 *
 * Falls back to the classification field while that field carries no display
 * configuration at all, which is how an install that upgraded before an
 * administrator configured anything keeps the banner it has today. The fallback
 * switches off as soon as the field carries any actions, so an unticked Banner
 * means no banner.
 *
 * On the designated path the channel's own banner settings are honored: once a
 * channel has authored banner text, switching its banner off hides it whatever
 * attributes are designated, unless one of them is required. The authored text
 * wins over the designated default even when every attribute it references is
 * unset. Classification's color is enforced only while classification actually
 * appears on the banner; once the channel removes its token, the color is the
 * channel's.
 *
 * The classification field is matched by name because mobile does not persist
 * linked_field_id. That is sufficient rather than lax: the template field is
 * object_type='template' and the global field is 'system', so within the
 * channel-object fields the name is already unambiguous.
 *
 * @param fields channel-object fields in the access_control group, any order
 * @param values every property value on this channel
 * @param [bannerInfo] the channel's own banner_info: template, color and toggle
 * @param [attributesEnabled] whether the channel attributes feature is on
 */
export function deriveChannelAttributeBanner(
    fields: ChannelAttributeField[],
    values: ChannelAttributeValue[],
    bannerInfo?: ChannelBannerInfo,
    attributesEnabled = false,
): ChannelAttributeBannerState {
    const ordered = [...fields].sort(compareChannelAttributeFields);

    // With channel attributes off, only classification may produce a banner — it
    // ships on its own flag and predates this feature. Any other attribute
    // designating a banner is ignored until the feature it belongs to is enabled,
    // so a configured-but-disabled attribute cannot take over the channel banner.
    const candidates = attributesEnabled ? ordered : ordered.filter((field) => field.name === CLASSIFICATIONS_FIELD_NAME);

    const designatedFields = candidates.filter(hasBannerAction);
    const fallback = designatedFields.length > 0 ? undefined : candidates.find(
        (field) => field.name === CLASSIFICATIONS_FIELD_NAME && hasNoDisplayConfiguration(field),
    );

    if (designatedFields.length === 0 && !fallback) {
        return NO_BANNER;
    }

    const resolvedAttributes = resolveChannelAttributes(ordered, values);
    const templateAttributes = withoutUnresolvedOptions(resolvedAttributes);
    const authoredText = bannerInfo?.text;

    if (fallback) {
        const resolved = resolvedAttributes.find((attribute) => attribute.field.id === fallback.id);
        if (!resolved?.option?.name || resolved.unresolvedOptionIds?.length) {
            return NO_BANNER;
        }

        const text = authoredText ?
            renderBannerTemplate(authoredText, templateAttributes) :
            `**${resolved.option.name}**`;
        if (!text) {
            return NO_BANNER;
        }

        return {
            hasBanner: true,
            banner: {
                enabled: true,
                text,
                background_color: resolved.option.color || DEFAULT_BANNER_COLOR,
            },
        };
    }

    // A channel that never authored a banner carries enabled=false and still shows
    // the designated default, so the toggle only counts once text exists.
    const bannerRequired = designatedFields.some(isPropertyFieldRequired);
    if (authoredText !== undefined && !bannerInfo?.enabled && !bannerRequired) {
        return NO_BANNER;
    }

    const contributions = designatedFields.
        map((field) => resolvedAttributes.find((attribute) => attribute.field.id === field.id)).
        filter((attribute): attribute is ResolvedChannelAttribute => Boolean(
            attribute?.displayValue && !attribute.unresolvedOptionIds?.length,
        ));

    let text: string;
    if (authoredText !== undefined) {
        text = authoredText ? renderBannerTemplate(authoredText, templateAttributes) : '';
    } else if (contributions.length === 0) {
        return NO_BANNER;
    } else {
        text = contributions.map((attribute) => attribute.displayValue).join(' · ');
    }
    if (!text.trim()) {
        return NO_BANNER;
    }

    const classificationContribution = contributions.find((attribute) => attribute.field.name === CLASSIFICATIONS_FIELD_NAME);
    const classificationColor = classificationContribution?.option?.color;
    const classificationInBanner = Boolean(classificationColor) &&
        (authoredText === undefined || hasAttributeToken(authoredText, CLASSIFICATIONS_FIELD_NAME));

    let backgroundColor: string;
    if (classificationInBanner && classificationColor) {
        backgroundColor = classificationColor;
    } else {
        const colorContributions = contributions.filter((attribute) => attribute !== classificationContribution);
        backgroundColor = bannerInfo?.background_color ||
            (colorContributions.length === 1 ? colorContributions[0].option?.color : undefined) ||
            DEFAULT_BANNER_COLOR;
    }

    return {
        hasBanner: true,
        banner: {
            enabled: true,
            text,
            background_color: backgroundColor,
        },
    };
}

// A deleted option would otherwise render its raw id in the banner.
function withoutUnresolvedOptions(attributes: ResolvedChannelAttribute[]): ResolvedChannelAttribute[] {
    if (!attributes.some((attribute) => attribute.unresolvedOptionIds?.length)) {
        return attributes;
    }
    return attributes.map((attribute) => (attribute.unresolvedOptionIds?.length ? {...attribute, displayValue: '', displayValues: []} : attribute));
}

// Separators the banner composer offers. Excludes '-' and '/': a banner authored
// as "- {{classification}}" is a markdown list, and stripping its marker would
// rewrite what the author wrote.
const SEPARATORS = '·|';

const TOKEN_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/**
 * The channel's own banner_info text with its template resolved against this
 * channel's attribute values, matching the webapp.
 *
 * The native banner shows when no designated attribute has a value, and its
 * text is the same template the attribute banner renders, so without this an
 * unset attribute leaves its raw "{{name}}" token on screen. With channel
 * attributes off the text passes through untouched, as on the webapp.
 *
 * @param fields channel-object fields in the access_control group, any order
 * @param values every property value on this channel
 * @param [nativeBannerText] the channel's own banner_info.text template
 * @param [attributesEnabled] whether the channel attributes feature is on
 */
export function renderNativeBannerText(
    fields: ChannelAttributeField[],
    values: ChannelAttributeValue[],
    nativeBannerText?: string,
    attributesEnabled = false,
): string | undefined {
    if (!attributesEnabled || !nativeBannerText?.includes('{{')) {
        return nativeBannerText;
    }

    return renderBannerTemplate(nativeBannerText, resolveChannelAttributes(fields, values));
}

export function hasAttributeToken(text: string, fieldName: string): boolean {
    for (const match of text.matchAll(TOKEN_PATTERN)) {
        if (match[1] === fieldName) {
            return true;
        }
    }
    return false;
}

export function renderBannerTemplate(template: string, attributes: ResolvedChannelAttribute[]): string {
    if (!template || !template.includes('{{')) {
        return template;
    }

    const byName = new Map(attributes.map((attribute) => [attribute.field.name, attribute]));
    const substituted = template.replace(TOKEN_PATTERN, (_full, name: string) => {
        return byName.get(name)?.displayValue ?? '';
    });

    return tidySeparators(substituted);
}

/**
 * Removes unresolved `{{token}}` spans and tidies the punctuation they strand.
 *
 * This is a degradation guard, not a template renderer. banner_info.text arrives
 * already resolved from the server; a token surviving to the client means either
 * an older server or a re-resolve that has not run yet. Braces on screen are the
 * one outcome that cannot be defended, whereas an over-tidied banner is
 * recoverable, so the tokens go and the separators are cleaned up after them.
 */
export function stripUnresolvedTokens(text: string): string {
    if (!text.includes('{{')) {
        return text;
    }

    const stripped = text.replace(TOKEN_PATTERN, '');

    return tidySeparators(stripped);
}

function tidySeparators(text: string): string {
    const run = new RegExp(`(?:\\s*[${SEPARATORS}]\\s*){2,}`, 'g');
    const leading = new RegExp(`^[\\s${SEPARATORS}]+`);
    const trailing = new RegExp(`[\\s${SEPARATORS}]+$`);

    return text.
        replace(run, (match) => ` ${match.trim().charAt(0)} `).
        replace(leading, '').
        replace(trailing, '').
        replace(/\s{2,}/g, ' ');
}
