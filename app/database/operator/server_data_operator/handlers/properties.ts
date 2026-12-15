// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Q} from '@nozbe/watermelondb';

import {MM_TABLES} from '@constants/database';
import {
    transformPropertyFieldRecord,
    transformPropertyValueRecord,
} from '@database/operator/server_data_operator/transformers/properties';
import {getUniqueRawsBy} from '@database/operator/utils/general';
import {safeArrayCast} from '@utils/helpers';
import {logWarning} from '@utils/log';

import type ServerDataOperatorBase from '.';
import type {PropertyFieldModel, PropertyValueModel} from '@database/models/server';
import type Model from '@nozbe/watermelondb/Model';
import type {
    HandlePropertyFieldsArgs,
    HandlePropertyValuesArgs,
} from '@typings/database/database';

const {PROPERTY_FIELD, PROPERTY_VALUE} = MM_TABLES.SERVER;

export interface PropertiesHandlerMix {
    handlePropertyFields: (args: HandlePropertyFieldsArgs) => Promise<Model[]>;
    handlePropertyValues: (args: HandlePropertyValuesArgs) => Promise<Model[]>;
}

const PropertiesHandler = <TBase extends Constructor<ServerDataOperatorBase>>(superclass: TBase) => class extends superclass {
    /**
     * handlePropertyFields: Syncs the PropertyField table from a list of fields. Each field's
     * `delete_at` decides whether it is upserted (0) or deleted (non-zero); deleting a field also
     * removes its property values. When `groupId` is provided the list is treated as the
     * authoritative set for that group, so stored fields missing from it are pruned as well,
     * scoped to `objectTypes` when given.
     */
    handlePropertyFields = async ({fields: rawFields, groupId, objectTypes, prepareRecordsOnly = true}: HandlePropertyFieldsArgs): Promise<Model[]> => {
        const fields = safeArrayCast<PropertyField>(rawFields);
        if (!fields.length && !groupId) {
            logWarning('handlePropertyFields was called without any fields to sync or a groupId to prune');
            return [];
        }

        const activeFields = fields.filter((f) => f.delete_at === 0);
        const activeIds = new Set(activeFields.map((f) => f.id));
        const deleteIds = new Set(fields.filter((f) => f.delete_at !== 0).map((f) => f.id));

        if (groupId) {
            const clauses = [Q.where('group_id', groupId)];
            if (objectTypes?.length) {
                clauses.push(Q.where('object_type', Q.oneOf(objectTypes)));
            }
            const existing = await this.database.collections.get<PropertyFieldModel>(PROPERTY_FIELD).query(...clauses).fetch();
            for (const record of existing) {
                if (!activeIds.has(record.id)) {
                    deleteIds.add(record.id);
                }
            }
        }

        const models: Model[] = [];

        if (activeFields.length) {
            const upserts = await this.handleRecords({
                fieldName: 'id',
                transformer: transformPropertyFieldRecord,
                createOrUpdateRawValues: getUniqueRawsBy({raws: activeFields, key: 'id'}),
                tableName: PROPERTY_FIELD,
                prepareRecordsOnly: true,
            }, 'handlePropertyFields');
            models.push(...upserts);
        }

        if (deleteIds.size) {
            const ids = [...deleteIds];
            const [fieldsToDelete, valuesToDelete] = await Promise.all([
                this.database.collections.get<PropertyFieldModel>(PROPERTY_FIELD).query(Q.where('id', Q.oneOf(ids))).fetch(),
                this.database.collections.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('field_id', Q.oneOf(ids))).fetch(),
            ]);
            models.push(
                ...fieldsToDelete.map((f) => f.prepareDestroyPermanently()),
                ...valuesToDelete.map((v) => v.prepareDestroyPermanently()),
            );
        }

        if (models.length && !prepareRecordsOnly) {
            await this.batchRecords(models, 'handlePropertyFields');
        }

        return models;
    };

    /**
     * handlePropertyValues: Syncs the PropertyValue table from a list of values. Each value's
     * `delete_at` decides whether it is upserted (0) or deleted (non-zero). An existing value is
     * only overwritten by one that is not older. When `targetId` or `targetIds` is provided the
     * list is treated as the authoritative set for those targets, so stored values missing from
     * it are pruned as well, scoped to `groupId` when provided.
     */
    handlePropertyValues = async ({values: rawValues, targetId, targetIds, groupId, prepareRecordsOnly = true}: HandlePropertyValuesArgs): Promise<Model[]> => {
        const values = safeArrayCast<PropertyValue>(rawValues);
        const pruneTargetIds = [...new Set([...(targetIds ?? []), ...(targetId ? [targetId] : [])])];
        if (!values.length && !pruneTargetIds.length) {
            logWarning('handlePropertyValues was called without any values to sync or a target to prune');
            return [];
        }

        const activeValues = values.filter((v) => v.delete_at === 0);
        const activeIds = new Set(activeValues.map((v) => v.id));
        const deleteIds = new Set(values.filter((v) => v.delete_at !== 0).map((v) => v.id));

        if (pruneTargetIds.length) {
            const clauses = [Q.where('target_id', Q.oneOf(pruneTargetIds))];
            if (groupId) {
                clauses.push(Q.where('group_id', groupId));
            }
            const existing = await this.database.collections.get<PropertyValueModel>(PROPERTY_VALUE).query(...clauses).fetch();
            for (const record of existing) {
                if (!activeIds.has(record.id)) {
                    deleteIds.add(record.id);
                }
            }
        }

        const models: Model[] = [];

        if (activeValues.length) {
            const upserts = await this.handleRecords({
                fieldName: 'id',
                transformer: transformPropertyValueRecord,
                createOrUpdateRawValues: getUniqueRawsBy({raws: activeValues, key: 'id'}),
                tableName: PROPERTY_VALUE,
                prepareRecordsOnly: true,

                // >= so the same update_at written twice is still rewritten, which a PATCH echo relies on.
                shouldUpdate: (e: PropertyValueModel, n: PropertyValue) => n.update_at >= e.updateAt,
            }, 'handlePropertyValues');
            models.push(...upserts);
        }

        if (deleteIds.size) {
            const valuesToDelete = await this.database.collections.get<PropertyValueModel>(PROPERTY_VALUE).query(Q.where('id', Q.oneOf([...deleteIds]))).fetch();
            models.push(...valuesToDelete.map((v) => v.prepareDestroyPermanently()));
        }

        if (models.length && !prepareRecordsOnly) {
            await this.batchRecords(models, 'handlePropertyValues');
        }

        return models;
    };
};

export default PropertiesHandler;
