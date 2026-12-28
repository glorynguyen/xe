import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import { liveQuery } from 'dexie';
import { DEFAULT_REMINDER_TYPES } from '../defaults';
import {
  LocalMaintenanceRecord,
  maintenanceRecordsTable,
  vehiclesTable,
  reminderTypesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  receiptPhotoJobsTable,
} from '../localDb';
import { createReceiptPhotoJobId, enqueueReceiptPhotoJobInTransaction } from '../receiptPhotoJobs';
import localDb from '../localDb';
import { MaintenanceRecord } from '../../types';
import {
  IMaintenanceRecordProvider,
  MaintenanceRecordData,
  MaintenanceRecordUpdateData,
} from './types';

function createStableId(): string {
  return crypto.randomUUID();
}

function parseLocalVehicleId(vehicleId: string | number): number {
  const id = Number(vehicleId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid vehicle ID: ${vehicleId}`);
  }
  return id;
}

function getReceiptPhotoIds(photos: LocalMaintenanceRecord['receiptPhotos']): string[] {
  return Array.from(new Set((photos ?? []).map((photo) => photo.id)));
}

export class IndexedDBMaintenanceRecordProvider implements IMaintenanceRecordProvider {
  constructor(private readonly userId = 'local') {}

  getMaintenanceRecords(
    onUpdate: (data: MaintenanceRecord[]) => void,
    vehicleId?: string,
    reminderTypeId?: string,
  ): () => void {
    const subscription = liveQuery(async () => {
      let collection = maintenanceRecordsTable.toCollection();

      if (vehicleId) {
        collection = maintenanceRecordsTable.where('vehicleId').equals(parseInt(vehicleId));
      }

      let records = (await collection.reverse().sortBy('date')).filter(
        (record) => (record.userId ?? 'local') === this.userId,
      );

      if (reminderTypeId) {
        records = records.filter((record) => record.reminderTypeId === reminderTypeId);
      }

      return records;
    }).subscribe({
      next: (localRecords) => onUpdate(localRecords.map(this.mapToMaintenanceRecord)),
      error: (error) => console.error('Error observing maintenance records:', error),
    });

    return () => subscription.unsubscribe();
  }

  private async getRemoteVehicleReference(
    localVehicleId: number,
  ): Promise<{ remoteVehicleId: string; dependencies: string[] }> {
    const vehicle = await vehiclesTable.get(localVehicleId);
    if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) {
      throw new Error('The maintenance record must reference a Vehicle owned by this account.');
    }

    const vehicleIdentity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'vehicle', String(localVehicleId)])
      .first();
    if (!vehicleIdentity?.remoteId) {
      throw new Error(
        `Vehicle ${localVehicleId} has no remote identity; refusing to enqueue a maintenance record without a valid parent reference.`,
      );
    }

    const vehicleOperations = await syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(
        [this.userId, 'vehicle', String(localVehicleId), 0],
        [this.userId, 'vehicle', String(localVehicleId), Number.MAX_SAFE_INTEGER],
      )
      .toArray();
    const pendingVehicleOperations = vehicleOperations.filter(
      (operation) => operation.status !== 'acknowledged',
    );
    if (pendingVehicleOperations.some((operation) => operation.operationType === 'delete')) {
      throw new Error('Cannot create or update a maintenance record for a Vehicle pending deletion.');
    }

    return {
      remoteVehicleId: vehicleIdentity.remoteId,
      dependencies: pendingVehicleOperations.map((operation) => operation.operationId),
    };
  }

  private async getRemoteReferences(
    localVehicleId: number,
    reminderTypeId: string,
  ): Promise<{ remoteVehicleId: string; remoteReminderTypeId: string; dependencies: string[] }> {
    const vehicleReference = await this.getRemoteVehicleReference(localVehicleId);
    let remoteReminderTypeId = reminderTypeId;
    const isBuiltIn = DEFAULT_REMINDER_TYPES.some((type) => String(type.id) === reminderTypeId);
    const dependencies = [...vehicleReference.dependencies];

    if (!isBuiltIn) {
      // reminderTypes uses an auto-increment numeric Dexie key, while
      // MaintenanceRecord.reminderTypeId is serialized as a string. Resolve
      // numeric local IDs using the same key type Dexie stored.
      const localReminderTypeKey = /^\d+$/.test(reminderTypeId)
        ? Number(reminderTypeId)
        : reminderTypeId;
      const reminderType = await reminderTypesTable.get(localReminderTypeKey);
      if (!reminderType?.isCustom || (reminderType.userId ?? 'local') !== this.userId) {
        throw new Error('The maintenance record must reference a reminder type owned by this account.');
      }
      if (
        reminderType.vehicleId !== undefined &&
        String(reminderType.vehicleId) !== String(localVehicleId)
      ) {
        throw new Error('The custom reminder type belongs to a different Vehicle.');
      }
      const reminderIdentity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([this.userId, 'reminderType', reminderTypeId])
        .first();
      if (!reminderIdentity?.remoteId) {
        throw new Error(
          `Custom reminder type ${reminderTypeId} has no remote identity; refusing to enqueue a maintenance record.`,
        );
      }
      const reminderOperations = await syncOutboxTable
        .where('[userId+entityType+localId+sequence]')
        .between(
          [this.userId, 'reminderType', reminderTypeId, 0],
          [this.userId, 'reminderType', reminderTypeId, Number.MAX_SAFE_INTEGER],
        )
        .toArray();
      const pendingReminderOperations = reminderOperations.filter(
        (operation) => operation.status !== 'acknowledged',
      );
      if (pendingReminderOperations.some((operation) => operation.operationType === 'delete')) {
        throw new Error('Cannot use a custom reminder type pending deletion.');
      }
      remoteReminderTypeId = reminderIdentity.remoteId;
      dependencies.push(...pendingReminderOperations.map((operation) => operation.operationId));
    }

    return {
      remoteVehicleId: vehicleReference.remoteVehicleId,
      remoteReminderTypeId,
      dependencies: Array.from(new Set(dependencies)),
    };
  }

  private buildRemotePayload(
    record: LocalMaintenanceRecord,
    remoteVehicleId: string,
    remoteReminderTypeId: string,
  ): Record<string, unknown> {
    return {
      userId: this.userId,
      vehicleId: remoteVehicleId,
      reminderTypeId: remoteReminderTypeId,
      date: record.date,
      odometer: record.odometer,
      ...(record.cost !== undefined ? { cost: record.cost } : {}),
      ...(record.currency !== undefined ? { currency: record.currency } : {}),
      ...(record.serviceProviderName !== undefined
        ? { serviceProviderName: record.serviceProviderName }
        : {}),
      ...(record.serviceProviderPhone !== undefined
        ? { serviceProviderPhone: record.serviceProviderPhone }
        : {}),
      ...(record.serviceProviderAddress !== undefined
        ? { serviceProviderAddress: record.serviceProviderAddress }
        : {}),
      ...(record.warrantyUntilDate !== undefined
        ? { warrantyUntilDate: record.warrantyUntilDate }
        : {}),
      ...(record.warrantyUntilOdometer !== undefined
        ? { warrantyUntilOdometer: record.warrantyUntilOdometer }
        : {}),
      ...(record.notes !== undefined ? { notes: record.notes } : {}),
      ...(record.receiptPhotos !== undefined ? { receiptPhotos: record.receiptPhotos } : {}),
      createdAt: record.createdAt,
    };
  }

  async addMaintenanceRecord(data: MaintenanceRecordData): Promise<void> { return withIndexedDbMutationLock(async () => {
    const localVehicleId = parseLocalVehicleId(data.vehicleId);
    const now = new Date();
    const operationId = this.userId === 'local' ? undefined : createStableId();
    const localRecord: Omit<LocalMaintenanceRecord, 'id'> = {
      vehicleId: localVehicleId,
      userId: this.userId,
      reminderTypeId: data.reminderTypeId,
      date: data.date,
      odometer: data.odometer,
      cost: data.cost,
      currency: data.currency,
      serviceProviderName: data.serviceProviderName,
      serviceProviderPhone: data.serviceProviderPhone,
      serviceProviderAddress: data.serviceProviderAddress,
      warrantyUntilDate: data.warrantyUntilDate,
      warrantyUntilOdometer: data.warrantyUntilOdometer,
      notes: data.notes,
      receiptPhotos: data.receiptPhotos,
      ...(this.userId !== 'local' ? { syncRevision: 1 } : {}),
      createdAt: now,
    };

    if (this.userId === 'local') {
      await maintenanceRecordsTable.add(localRecord);
      return;
    }

    await localDb.transaction(
      'rw',
      [maintenanceRecordsTable, vehiclesTable, reminderTypesTable, syncIdentityMapTable, syncOutboxTable, receiptPhotoJobsTable],
      async () => {
        const references = await this.getRemoteReferences(localVehicleId, data.reminderTypeId);
        const localId = await maintenanceRecordsTable.add(localRecord);
        if (typeof localId !== 'number' || !Number.isSafeInteger(localId)) {
          throw new Error('Dexie did not return a valid numeric maintenance record ID');
        }
        const remoteId = createStableId();
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'maintenanceRecord',
          localId: String(localId),
          remoteId,
          createdAt: now,
          updatedAt: now,
        });
        const persistedRecord: LocalMaintenanceRecord = { ...localRecord, id: localId };
        await syncOutboxTable.add({
          operationId: operationId!,
          userId: this.userId,
          entityType: 'maintenanceRecord',
          localId: String(localId),
          remoteId,
          operationType: 'create',
          payload: this.buildRemotePayload(
            persistedRecord,
            references.remoteVehicleId,
            references.remoteReminderTypeId,
          ),
          dependsOnOperationIds: references.dependencies,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });
        for (const photoId of getReceiptPhotoIds(localRecord.receiptPhotos)) {
          await enqueueReceiptPhotoJobInTransaction(
            this.userId, photoId, 'upload', now,
            createReceiptPhotoJobId(operationId!, photoId, 'upload'),
          );
        }
      },
    );
  
}); }

  async updateMaintenanceRecord(
    recordId: string,
    updates: MaintenanceRecordUpdateData,
  ): Promise<void> { return withIndexedDbMutationLock(async () => {
    const id = Number(recordId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(`Invalid record ID: ${recordId}`);
    }

    if (this.userId === 'local') {
      const existing = await maintenanceRecordsTable.get(id);
      if (!existing || (existing.userId ?? 'local') !== this.userId) return;
      const { vehicleId: _, ...rest } = updates;
      const localUpdates: Partial<LocalMaintenanceRecord> = { ...rest };
      if (updates.vehicleId !== undefined) {
        localUpdates.vehicleId = parseLocalVehicleId(updates.vehicleId);
      }
      await maintenanceRecordsTable.update(id, localUpdates);
      return;
    }

    await localDb.transaction(
      'rw',
      [maintenanceRecordsTable, vehiclesTable, reminderTypesTable, syncIdentityMapTable, syncOutboxTable, receiptPhotoJobsTable],
      async () => {
        const existing = await maintenanceRecordsTable.get(id);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        if (
          updates.vehicleId !== undefined &&
          parseLocalVehicleId(updates.vehicleId) !== existing.vehicleId
        ) {
          throw new Error('A maintenance record cannot be moved to a different Vehicle.');
        }

        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'maintenanceRecord', String(id)])
          .first();
        if (!identity?.remoteId) {
          throw new Error(
            `Maintenance record ${recordId} has no remote identity; refusing to enqueue an unsafe update.`,
          );
        }

        const localVehicleId =
          updates.vehicleId !== undefined ? parseLocalVehicleId(updates.vehicleId) : existing.vehicleId;
        const { vehicleId: _, ...rest } = updates;
        const updatedRecord: LocalMaintenanceRecord = {
          ...existing,
          ...rest,
          vehicleId: localVehicleId,
          syncRevision: existing.syncRevision ?? 0,
        };
        const references = await this.getRemoteReferences(
          localVehicleId,
          updatedRecord.reminderTypeId,
        );
        const previousOperations = await syncOutboxTable
          .where('[userId+entityType+localId+sequence]')
          .between(
            [this.userId, 'maintenanceRecord', String(id), 0],
            [this.userId, 'maintenanceRecord', String(id), Number.MAX_SAFE_INTEGER],
          )
          .toArray();
        const recordOperations = previousOperations.filter(
          (operation) => operation.entityType === 'maintenanceRecord',
        );
        const pendingRecordOperations = recordOperations.filter(
          (operation) => operation.status !== 'acknowledged',
        );
        if (pendingRecordOperations.some(
          (operation) => operation.operationType === 'delete',
        )) {
          throw new Error('Cannot update a Maintenance Record pending deletion.');
        }
        if (pendingRecordOperations.some(
          (operation) => operation.operationType === 'update' && operation.baseRevision === undefined,
        )) {
          throw new Error(
            'A legacy pending Maintenance Record update has no base revision; reconcile it before creating another update.',
          );
        }
        const latestPendingRecordOperation =
          pendingRecordOperations[pendingRecordOperations.length - 1];
        const acknowledgedRevision = recordOperations.reduce(
          (revision, operation) => Math.max(revision, operation.acknowledgedRevision ?? 0),
          0,
        );
        const operationBaseRevision =
          latestPendingRecordOperation?.operationType === 'create'
            ? 1
            : latestPendingRecordOperation?.operationType === 'update'
              ? (latestPendingRecordOperation.baseRevision ?? 0) + 1
              : acknowledgedRevision;
        const baseRevision = Math.max(existing.syncRevision ?? 0, operationBaseRevision);
        if (!Number.isSafeInteger(baseRevision) || baseRevision < 0 || baseRevision === Number.MAX_SAFE_INTEGER) {
          throw new Error('Maintenance record has an invalid or exhausted sync revision.');
        }
        const nextRevision = baseRevision + 1;
        updatedRecord.syncRevision = nextRevision;
        const dependencies = Array.from(
          new Set([
            ...previousOperations
              .filter((operation) => operation.status !== 'acknowledged')
              .map((operation) => operation.operationId),
            ...references.dependencies,
          ]),
        );

        const operationId = createStableId();
        const operationCreatedAt = new Date();
        await syncOutboxTable.add({
          operationId,
          userId: this.userId,
          entityType: 'maintenanceRecord',
          localId: String(id),
          remoteId: identity.remoteId,
          operationType: 'update',
          baseRevision,
          payload: this.buildRemotePayload(updatedRecord, references.remoteVehicleId, references.remoteReminderTypeId),
          dependsOnOperationIds: dependencies,
          createdAt: operationCreatedAt,
          status: 'pending',
          attemptCount: 0,
        });

        const previousPhotoIds = new Set(getReceiptPhotoIds(existing.receiptPhotos));
        const nextPhotoIds = new Set(getReceiptPhotoIds(updatedRecord.receiptPhotos));
        const photoMutationAt = operationCreatedAt;
        for (const photoId of nextPhotoIds) {
          if (!previousPhotoIds.has(photoId)) {
            await enqueueReceiptPhotoJobInTransaction(
              this.userId, photoId, 'upload', photoMutationAt,
              createReceiptPhotoJobId(operationId, photoId, 'upload'),
            );
          }
        }
        for (const photoId of previousPhotoIds) {
          if (!nextPhotoIds.has(photoId)) {
            await enqueueReceiptPhotoJobInTransaction(
              this.userId, photoId, 'delete', photoMutationAt,
              createReceiptPhotoJobId(operationId, photoId, 'delete'),
            );
          }
        }

        await maintenanceRecordsTable.update(id, {
          ...rest,
          ...(updates.vehicleId !== undefined ? { vehicleId: localVehicleId } : {}),
          syncRevision: nextRevision,
        });
      },
    );
  
}); }

  async deleteMaintenanceRecord(recordId: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    const id = Number(recordId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(`Invalid record ID: ${recordId}`);
    }

    if (this.userId === 'local') {
      const existing = await maintenanceRecordsTable.get(id);
      if (existing && (existing.userId ?? 'local') === this.userId) {
        await maintenanceRecordsTable.delete(id);
      }
      return;
    }

    await localDb.transaction(
      'rw',
      [maintenanceRecordsTable, vehiclesTable, reminderTypesTable, syncIdentityMapTable, syncOutboxTable, receiptPhotoJobsTable],
      async () => {
        const existing = await maintenanceRecordsTable.get(id);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;

        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'maintenanceRecord', String(id)])
          .first();
        if (!identity?.remoteId) {
          throw new Error(
            `Maintenance record ${recordId} has no remote identity; refusing to enqueue an unsafe delete.`,
          );
        }

        const references = await this.getRemoteVehicleReference(existing.vehicleId);
        const previousOperations = await syncOutboxTable
          .where('[userId+entityType+localId+sequence]')
          .between(
            [this.userId, 'maintenanceRecord', String(id), 0],
            [this.userId, 'maintenanceRecord', String(id), Number.MAX_SAFE_INTEGER],
          )
          .toArray();
        const recordOperations = previousOperations.filter(
          (operation) => operation.entityType === 'maintenanceRecord',
        );
        const pendingRecordOperations = recordOperations.filter(
          (operation) => operation.status !== 'acknowledged',
        );
        if (pendingRecordOperations.some(
          (operation) => operation.operationType === 'update' && operation.baseRevision === undefined,
        )) {
          throw new Error(
            'A legacy pending Maintenance Record update has no base revision; reconcile it before deleting this record.',
          );
        }
        const latestPendingRecordOperation =
          pendingRecordOperations[pendingRecordOperations.length - 1];
        const acknowledgedRevision = recordOperations.reduce(
          (revision, operation) => Math.max(revision, operation.acknowledgedRevision ?? 0),
          0,
        );
        const operationBaseRevision =
          latestPendingRecordOperation?.operationType === 'create'
            ? 1
            : latestPendingRecordOperation?.operationType === 'update'
              ? (latestPendingRecordOperation.baseRevision ?? 0) + 1
              : acknowledgedRevision;
        const baseRevision = Math.max(existing.syncRevision ?? 0, operationBaseRevision);
        if (!Number.isSafeInteger(baseRevision) || baseRevision < 0) {
          throw new Error('Maintenance record has an invalid sync revision.');
        }
        const dependencies = Array.from(
          new Set([
            ...previousOperations
              .filter((operation) => operation.status !== 'acknowledged')
              .map((operation) => operation.operationId),
            ...references.dependencies,
          ]),
        );

        const operationId = createStableId();
        const operationCreatedAt = new Date();
        await syncOutboxTable.add({
          operationId,
          userId: this.userId,
          entityType: 'maintenanceRecord',
          localId: String(id),
          remoteId: identity.remoteId,
          operationType: 'delete',
          baseRevision,
          payload: { vehicleId: references.remoteVehicleId },
          dependsOnOperationIds: dependencies,
          createdAt: operationCreatedAt,
          status: 'pending',
          attemptCount: 0,
        });
        const photoMutationAt = operationCreatedAt;
        for (const photoId of getReceiptPhotoIds(existing.receiptPhotos)) {
          await enqueueReceiptPhotoJobInTransaction(
            this.userId, photoId, 'delete', photoMutationAt,
            createReceiptPhotoJobId(operationId, photoId, 'delete'),
          );
        }
        await maintenanceRecordsTable.delete(id);
      },
    );
  
}); }

  async getLastMaintenanceRecord(
    vehicleId: string,
    reminderTypeId: string,
  ): Promise<MaintenanceRecord | null> {
    const record = await maintenanceRecordsTable
      .where('vehicleId')
      .equals(parseInt(vehicleId))
      .and(
        (item) =>
          (item.userId ?? 'local') === this.userId && item.reminderTypeId === reminderTypeId,
      )
      .reverse()
      .sortBy('date')
      .then((records) => records[0]);

    return record ? this.mapToMaintenanceRecord(record) : null;
  }

  private mapToMaintenanceRecord(local: LocalMaintenanceRecord): MaintenanceRecord {
    return {
      id: local.id?.toString() || '',
      vehicleId: local.vehicleId.toString(),
      userId: local.userId ?? 'local',
      reminderTypeId: local.reminderTypeId,
      date: local.date,
      odometer: local.odometer,
      cost: local.cost,
      currency: local.currency,
      serviceProviderName: local.serviceProviderName,
      serviceProviderPhone: local.serviceProviderPhone,
      serviceProviderAddress: local.serviceProviderAddress,
      warrantyUntilDate: local.warrantyUntilDate,
      warrantyUntilOdometer: local.warrantyUntilOdometer,
      notes: local.notes,
      receiptPhotos: local.receiptPhotos,
      revision: local.syncRevision,
      createdAt: local.createdAt,
    };
  }
}
