import { withIndexedDbExclusiveLock } from './indexedDbCoordination';
// src/services/syncService.ts
// Complete sync architecture for merging IndexedDB with Firebase

import { AuthUser } from '../types';
import type { Table } from 'dexie';
import {
  vehiclesTable,
  oilChangesTable,
  maintenanceRecordsTable,
  reminderTypesTable,
  fuelRecordsTable,
  partsTable,
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  vehicleDocumentsTable,
  syncIdentityMapTable,
  syncOutboxTable,
} from './localDb';
import {
  collection,
  getDocsFromServer,
  writeBatch,
  doc,
  setDoc,
  query,
  where,
  limit,
  Timestamp,
  serverTimestamp,
  runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import { cleanData } from '../utils/cleanData';
import { reconcileFuelRecordSnapshots } from './fuelRecordSnapshotReconciliation';
import { reconcilePartSnapshots } from './partSnapshotReconciliation';
import { reconcileOilChangeSnapshots } from './oilChangeSnapshotReconciliation';
import { mapFirestoreVehicleToLocal, mapLocalVehicleToFirestore } from '../utils/vehicleSyncMapper';
import localDb from './localDb';
import { nextVehicleRevision, readVehicleRevision } from './vehicleRevision';

function migrationDocumentId(userId: string, entity: string, localId: string | number): string {
  // A deterministic document ID makes retrying a partially completed migration idempotent.
  return `legacy_${userId}_${entity}_${encodeURIComponent(String(localId))}`;
}

async function persistSyncIdentity(
  userId: string,
  entityType:
    | 'vehicle'
    | 'reminderType'
    | 'maintenanceRecord'
    | 'inspectionChecklistState'
    | 'inspectionLog'
    | 'vehicleDocument',
  localId: string | number,
  remoteId: string,
  remoteRevision?: number,
): Promise<void> {
  const key = [userId, entityType, String(localId)];
  const existing = await syncIdentityMapTable
    .where('[userId+entityType+localId]')
    .equals(key)
    .first();
  if (existing) {
    if (existing.remoteId !== remoteId) {
      throw new Error(`Conflicting remote identity for ${entityType} ${localId}`);
    }
    if (remoteRevision !== undefined && existing.id !== undefined &&
        existing.remoteRevision !== remoteRevision) {
      await syncIdentityMapTable.update(existing.id, {
        remoteRevision: Math.max(existing.remoteRevision ?? 0, remoteRevision),
        updatedAt: new Date(),
      });
    }
    return;
  }
  const now = new Date();
  await syncIdentityMapTable.add({
    userId,
    entityType,
    localId: String(localId),
    remoteId,
    ...(remoteRevision !== undefined ? { remoteRevision } : {}),
    createdAt: now,
    updatedAt: now,
  });
}

interface SyncStatus {
  lastSyncTimestamp: number;
  migrationCompleted: boolean;
  hasLocalData: boolean;
  hasUnclaimedLocalData: boolean;
  hasCloudData: boolean;
}

/**
 * Main sync service - handles all data synchronization between local and cloud
 */
export class SyncService {
  private userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  private isOwnedLocalRecord(record: { userId?: string }): boolean {
    return record.userId === this.userId;
  }

  private isUnclaimedLocalRecord(record: { userId?: string }): boolean {
    return !record.userId || record.userId === 'local';
  }

  /**
   * Ownership recovery changes which account owns materialized rows. Do not
   * perform that transition while this account still has durable local intent
   * that may refer to the pre-claim state.
   *
   * Call only inside a Dexie transaction that includes syncOutboxTable so the
   * guard and ownership update are serialized with outbox writers.
   */
  private async assertNoPendingOperationsForOwnershipClaim(): Promise<void> {
    const pendingOperations = await syncOutboxTable
      .where('userId')
      .equals(this.userId)
      .filter((operation) => operation.status !== 'acknowledged')
      .count();

    if (pendingOperations > 0) {
      throw new Error(
        `Cannot claim local data while ${pendingOperations} sync operation(s) are pending; replay or reconcile them first.`,
      );
    }
  }

  async hasUnclaimedLocalData(): Promise<boolean> {
    // Every device-local domain row needs an explicit ownership decision before
    // it can participate in account sync. Returning-account recovery still
    // deliberately excludes these entities; only the explicit claim action owns them.
    const records = await Promise.all([
      vehiclesTable.toArray(),
      oilChangesTable.toArray(),
      maintenanceRecordsTable.toArray(),
      reminderTypesTable.toArray().then((types) => types.filter((type) => type.isCustom)),
      fuelRecordsTable.toArray(),
      partsTable.toArray(),
      inspectionChecklistStatesTable.toArray(),
      inspectionLogsTable.toArray(),
      vehicleDocumentsTable.toArray(),
    ]);
    return records.flat().some((record) => this.isUnclaimedLocalRecord(record));
  }

  /**
   * Legacy device data has no verified account owner. Claiming it is only
   * allowed after the user explicitly chooses "Claim Device Data".
   */
  private async claimUnclaimedLocalData(): Promise<void> { return withIndexedDbExclusiveLock('claimUnclaimedLocalData', async () => {
    const claim = async <T extends { userId?: string }>(
      table: Table<T>,
      predicate: (record: T) => boolean = this.isUnclaimedLocalRecord,
    ) => {
      await table
        .toCollection()
        .filter(predicate)
        .modify((record) => {
          record.userId = this.userId;
        });
    };

    await localDb.transaction(
      'rw',
      [
        vehiclesTable,
        oilChangesTable,
        maintenanceRecordsTable,
        fuelRecordsTable,
        partsTable,
        inspectionChecklistStatesTable,
        inspectionLogsTable,
        vehicleDocumentsTable,
        reminderTypesTable,
        syncOutboxTable,
      ],
      async () => {
        await this.assertNoPendingOperationsForOwnershipClaim();
        await Promise.all([
          claim(vehiclesTable),
          claim(oilChangesTable),
          claim(maintenanceRecordsTable),
          claim(fuelRecordsTable),
          claim(partsTable),
          claim(inspectionChecklistStatesTable),
          claim(inspectionLogsTable),
          claim(vehicleDocumentsTable),
          claim(
            reminderTypesTable,
            (record: { userId?: string; isCustom?: boolean }) =>
              Boolean(record.isCustom) && this.isUnclaimedLocalRecord(record),
          ),
        ]);
      },
    );
  
}); }

  /**
   * Recover legacy rows for a returning account after schema v11 assigned
   * unscoped rows to the device-local owner. We only do this when this account
   * has a completed migration marker and no other account has one, which is
   * evidence that the pre-v11 device data belonged to this account.
   *
   * Device-local tables (legacy oil changes, fuel and parts) are deliberately
   * excluded and remain on this device.
   */
  async claimLegacyDataForReturningAccount(): Promise<boolean> { return withIndexedDbExclusiveLock('claimLegacyDataForReturningAccount', async () => {
    const migrationKey = `migration_completed_${this.userId}`;
    if (localStorage.getItem(migrationKey) !== 'true') return false;

    const completedAccounts = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index),
    ).filter((key): key is string => Boolean(key && key.startsWith('migration_completed_')));

    if (completedAccounts.length !== 1 || completedAccounts[0] !== migrationKey) {
      return false;
    }

    const claim = async <T extends { userId?: string }>(
      table: Table<T>,
      predicate: (record: T) => boolean = this.isUnclaimedLocalRecord,
    ) => {
      await table
        .toCollection()
        .filter(predicate)
        .modify((record) => {
          record.userId = this.userId;
        });
    };

    await localDb.transaction(
      'rw',
      [
        vehiclesTable,
        oilChangesTable,
        maintenanceRecordsTable,
        fuelRecordsTable,
        partsTable,
        reminderTypesTable,
        inspectionChecklistStatesTable,
        inspectionLogsTable,
        vehicleDocumentsTable,
        syncOutboxTable,
      ],
      async () => {
        await this.assertNoPendingOperationsForOwnershipClaim();
        await Promise.all([
          claim(vehiclesTable),
          claim(maintenanceRecordsTable),
          claim(
            reminderTypesTable,
            (record) =>
              Boolean((record as { isCustom?: boolean }).isCustom) &&
              this.isUnclaimedLocalRecord(record),
          ),
          claim(inspectionChecklistStatesTable),
          claim(inspectionLogsTable),
          claim(vehicleDocumentsTable),
        ]);
      },
    );

    return true;
  
}); }

  /**
   * Step 1: Check sync status - determine what data exists where
   */
  async checkSyncStatus(): Promise<SyncStatus> {
    const [
      localVehicles,
      localOilChanges,
      localRecords,
      allLocalTypes,
      localFuelRecords,
      localParts,
      localInspectionStates,
      localInspectionLogs,
      localDocs,
    ] = await Promise.all([
      vehiclesTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      oilChangesTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      maintenanceRecordsTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      reminderTypesTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      fuelRecordsTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      partsTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      inspectionChecklistStatesTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      inspectionLogsTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      vehicleDocumentsTable
        .toArray()
        .then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
    ]);
    const localTypes = allLocalTypes.filter((t) => t.isCustom && this.isOwnedLocalRecord(t));
    const hasUnclaimedLocalData = await this.hasUnclaimedLocalData();

    // Only existence matters here, so fetch at most one doc per collection, in parallel.
    const hasCloudDocs = (collectionName: string) =>
      getDocsFromServer(query(collection(db, collectionName), where('userId', '==', this.userId), limit(1)));
    const [
      cloudVehicles,
      cloudOilChanges,
      cloudRecords,
      cloudFuelRecords,
      cloudParts,
      cloudTypes,
      cloudInspectionStates,
      cloudInspectionLogs,
      cloudDocs,
    ] = await Promise.all([
      hasCloudDocs('vehicles'),
      hasCloudDocs('oilChanges'),
      hasCloudDocs('maintenanceRecords'),
      hasCloudDocs('fuelRecords'),
      hasCloudDocs('parts'),
      hasCloudDocs('reminderTypes'),
      hasCloudDocs('inspectionChecklistStates'),
      hasCloudDocs('inspectionLogs'),
      hasCloudDocs('vehicleDocuments'),
    ]);

    const migrationKey = `migration_completed_${this.userId}`;
    const migrationCompleted = localStorage.getItem(migrationKey) === 'true';
    const lastSync = parseInt(localStorage.getItem(`last_sync_${this.userId}`) || '0');

    return {
      lastSyncTimestamp: lastSync,
      migrationCompleted,
      hasLocalData:
        localVehicles.length > 0 ||
        localOilChanges.length > 0 ||
        localRecords.length > 0 ||
        localTypes.length > 0 ||
        localFuelRecords.length > 0 ||
        localParts.length > 0 ||
        localInspectionStates.length > 0 ||
        localInspectionLogs.length > 0 ||
        localDocs.length > 0,
      hasUnclaimedLocalData,
      hasCloudData:
        !cloudVehicles.empty ||
        !cloudOilChanges.empty ||
        !cloudRecords.empty ||
        !cloudFuelRecords.empty ||
        !cloudParts.empty ||
        !cloudTypes.empty ||
        !cloudInspectionStates.empty ||
        !cloudInspectionLogs.empty ||
        !cloudDocs.empty,
    };
  }

  /**
   * Step 2: Perform initial migration when user first signs in
   */
  async performInitialMigration(): Promise<{
    success: boolean;
    vehiclesMigrated: number;
    recordsMigrated: number;
    typesMigrated: number;
    docsMigrated: number;
    errors: string[];
  }> { return withIndexedDbExclusiveLock('performInitialMigration', async () => {
    const errors: string[] = [];
    let vehiclesMigrated = 0;
    let recordsMigrated = 0;
    let typesMigrated = 0;

    try {
      const blockingOperations = await syncOutboxTable
        .where('userId')
        .equals(this.userId)
        .filter((operation) =>
          operation.status !== 'acknowledged' &&
          !operation.operationId.startsWith(`migration_${this.userId}_fuelRecord_`) &&
          !operation.operationId.startsWith(`migration_${this.userId}_part_`) &&
          !operation.operationId.startsWith(`migration_${this.userId}_oilChange_`),
        )
        .count();
      if (blockingOperations > 0) {
        throw new Error(
          `Cannot run the initial migration while ${blockingOperations} non-migration sync operation(s) are pending; replay or reconcile them first.`,
        );
      }

      // Get all local data
      const localVehicles = (await vehiclesTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );
      const localRecords = (await maintenanceRecordsTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );
      const localTypes = (await reminderTypesTable.toArray()).filter(
        (t) => t.isCustom && this.isOwnedLocalRecord(t),
      );
      const localInspectionStates = (await inspectionChecklistStatesTable.toArray()).filter(
        (record) => this.isOwnedLocalRecord(record),
      );
      const localInspectionLogs = (await inspectionLogsTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );
      const localDocs = (await vehicleDocumentsTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );
      const localOilChanges = (await oilChangesTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );
      const localFuelRecords = (await fuelRecordsTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );
      const localParts = (await partsTable.toArray()).filter((record) =>
        this.isOwnedLocalRecord(record),
      );

      console.log(
        `Starting migration: ${localVehicles.length} vehicles, ${localRecords.length} maintenance records, ${localTypes.length} custom types, ${localDocs.length} documents, ${localOilChanges.length} legacy Oil Changes, ${localFuelRecords.length} Fuel records, ${localParts.length} Parts`,
      );

      // Create maps before writing so Vehicle reminderIntervals can reference
      // deterministic remote reminder type IDs even though Vehicles migrate first.
      const vehicleIdMap = new Map<number | string, string>();
      const typeIdMap = new Map<string, string>();
      for (const type of localTypes) {
        if (type.id != null) {
          typeIdMap.set(
            String(type.id),
            doc(db, 'reminderTypes', migrationDocumentId(this.userId, 'reminderType', type.id)).id,
          );
        }
      }

      // Migrate Vehicles before reminder types so scoped types can be created
      // with their final remote parent ID on the first Firestore write.
      for (const vehicle of localVehicles) {
        try {
          if (vehicle.id == null) {
            errors.push(`Failed to migrate vehicle without an ID: ${vehicle.nickname}`);
            continue;
          }
          const vehicleRef = doc(
            db,
            'vehicles',
            migrationDocumentId(this.userId, 'vehicle', vehicle.id),
          );
          const newVehicleId = vehicleRef.id;

          // Map reminderIntervals to use new type IDs
          const newReminderIntervals: Record<string, { km?: number; days?: number }> = {};
          if (vehicle.reminderIntervals) {
            for (const [oldTypeId, interval] of Object.entries(vehicle.reminderIntervals)) {
              const newTypeId = typeIdMap.get(String(oldTypeId)) || oldTypeId;
              newReminderIntervals[newTypeId] = interval;
            }
          }

          const vehicleData = cleanData({
            ...mapLocalVehicleToFirestore(vehicle, this.userId, newReminderIntervals),
            lifecycle: 'active',
          });
          const revision = await runTransaction(db, async (transaction) => {
            const existing = await transaction.get(vehicleRef);
            if (!existing.exists()) {
              transaction.set(vehicleRef, { ...vehicleData, revision: 1 });
              return 1;
            }

            if (existing.data().userId !== this.userId) {
              throw new Error(`Migration Vehicle ${vehicle.id} belongs to another account`);
            }
            const nextRevision = nextVehicleRevision(readVehicleRevision(existing.data().revision));
            transaction.set(vehicleRef, { ...vehicleData, revision: nextRevision });
            return nextRevision;
          });
          await vehiclesTable.update(Number(vehicle.id), { syncRevision: revision });

          // Map old local ID to new Firebase ID
          if (vehicle.id) {
            vehicleIdMap.set(vehicle.id, newVehicleId);
            await persistSyncIdentity(this.userId, 'vehicle', vehicle.id, newVehicleId);
          }

          vehiclesMigrated++;
        } catch (error) {
          console.error('Error migrating vehicle:', vehicle, error);
          errors.push(`Failed to migrate vehicle: ${vehicle.nickname}`);
        }
      }

      // Create custom reminder types only after all Vehicle remote IDs are known.
      // vehicleId is immutable under the sync contract, so scoped types must be
      // created with the final remote ID rather than linked in a later update.
      for (const type of localTypes) {
        try {
          if (type.id == null) {
            errors.push(`Failed to migrate reminder type without an ID: ${type.name}`);
            continue;
          }

          const newTypeId = typeIdMap.get(String(type.id));
          if (!newTypeId) {
            errors.push(`Failed to allocate remote reminder type ID: ${type.name}`);
            continue;
          }

          let remoteVehicleId: string | undefined;
          if (type.vehicleId != null) {
            remoteVehicleId =
              vehicleIdMap.get(type.vehicleId) || vehicleIdMap.get(Number(type.vehicleId));
            if (!remoteVehicleId) {
              errors.push(`Failed to link reminder type to vehicle: ${type.name}`);
              continue;
            }
          }

          const reminderTypeRef = doc(db, 'reminderTypes', newTypeId);
          await runTransaction(db, async (transaction) => {
            const existing = await transaction.get(reminderTypeRef);
            if (!existing.exists()) return;

            const existingData = existing.data();
            if (existingData.userId !== this.userId) {
              throw new Error(`Migration reminder type ${type.id} belongs to another account`);
            }

            const existingVehicleId = existingData.vehicleId;
            const alreadyLinkedCorrectly = remoteVehicleId
              ? existingVehicleId === remoteVehicleId
              : existingVehicleId == null;
            if (alreadyLinkedCorrectly) return;

            // Older migrations wrote the local numeric Vehicle ID first and
            // linked it to the remote ID in a second write. Rules now make
            // vehicleId immutable, so recover only that exact known legacy
            // state by deleting the owned child before recreating it below.
            const isKnownLegacyLocalReference =
              type.vehicleId != null &&
              (typeof existingVehicleId === 'number' || typeof existingVehicleId === 'string') &&
              String(existingVehicleId) === String(type.vehicleId);
            if (!isKnownLegacyLocalReference) {
              throw new Error(
                `Migration reminder type ${type.id} has an unexpected Vehicle reference; refusing to overwrite it`,
              );
            }

            transaction.delete(reminderTypeRef);
          });

          await setDoc(
            reminderTypeRef,
            cleanData({
              userId: this.userId,
              name: type.name,
              icon: type.icon,
              isCustom: true,
              ...(remoteVehicleId ? { vehicleId: remoteVehicleId } : {}),
              defaultIntervalKm: type.defaultIntervalKm,
              defaultIntervalDays: type.defaultIntervalDays,
              createdAt: new Date(),
            }),
          );

          await persistSyncIdentity(this.userId, 'reminderType', type.id, newTypeId);
          typesMigrated++;
        } catch (error) {
          console.error('Error migrating reminder type:', type, error);
          errors.push(`Failed to migrate reminder type: ${type.name}`);
        }
      }

      // Firestore accepts at most 500 writes per batch. Leave headroom for
      // future migration metadata and commit deterministic chunks for safe retries.
      let batch = writeBatch(db);
      let writesInBatch = 0;
      let batchIdentityMappings: Array<{ localId: string; remoteId: string }> = [];
      const MAX_BATCH_WRITES = 450;

      // Migrate maintenance records with updated vehicle IDs and type IDs
      for (const record of localRecords) {
        let shouldCommitBatch = false;
        try {
          if (record.id == null) {
            errors.push('Failed to migrate maintenance record without an ID');
            continue;
          }
          const recordRef = doc(
            db,
            'maintenanceRecords',
            migrationDocumentId(this.userId, 'maintenanceRecord', record.id),
          );

          const newVehicleId = vehicleIdMap.get(record.vehicleId);
          const newTypeId = typeIdMap.get(String(record.reminderTypeId)) || record.reminderTypeId;

          if (!newVehicleId) {
            console.error('Could not find new vehicle ID for maintenance record:', record);
            errors.push(`Failed to migrate record: vehicle ID not found`);
            continue;
          }

          batch.set(
            recordRef,
            cleanData({
              userId: this.userId,
              vehicleId: newVehicleId,
              reminderTypeId: newTypeId,
              date: record.date,
              odometer: record.odometer,
              cost: record.cost,
              currency: record.currency,
              serviceProviderName: record.serviceProviderName,
              serviceProviderPhone: record.serviceProviderPhone,
              serviceProviderAddress: record.serviceProviderAddress,
              warrantyUntilDate: record.warrantyUntilDate,
              warrantyUntilOdometer: record.warrantyUntilOdometer,
              notes: record.notes,
              receiptPhotos: record.receiptPhotos || [],
              revision: 1,
              isDeleted: false,
              createOperationId: `migration_${this.userId}_${record.id}`,
              lastMutationOperationId: `migration_${this.userId}_${record.id}`,
              lastMutationRevision: 1,
              createdAt: record.createdAt,
            }),
          );

          batchIdentityMappings.push({ localId: String(record.id), remoteId: recordRef.id });
          recordsMigrated++;
          writesInBatch++;
          shouldCommitBatch = writesInBatch === MAX_BATCH_WRITES;
        } catch (error) {
          console.error('Error migrating maintenance record:', record, error);
          errors.push(`Failed to migrate maintenance record`);
        }

        // Commit outside the per-record catch so a failed batch aborts migration.
        if (shouldCommitBatch) {
          await batch.commit();
          for (const mapping of batchIdentityMappings) {
            await persistSyncIdentity(
              this.userId,
              'maintenanceRecord',
              mapping.localId,
              mapping.remoteId,
            );
            await maintenanceRecordsTable.update(Number(mapping.localId), { syncRevision: 1 });
          }
          batchIdentityMappings = [];
          batch = writeBatch(db);
          writesInBatch = 0;
        }
      }

      // Commit the final partial chunk. Deterministic IDs make retries idempotent.
      if (writesInBatch > 0) {
        await batch.commit();
        for (const mapping of batchIdentityMappings) {
          await persistSyncIdentity(
            this.userId,
            'maintenanceRecord',
            mapping.localId,
            mapping.remoteId,
          );
          await maintenanceRecordsTable.update(Number(mapping.localId), { syncRevision: 1 });
        }
      }

      for (const state of localInspectionStates) {
        const localVehicleId = parseInt(state.vehicleId, 10);
        const newVehicleId = vehicleIdMap.get(state.vehicleId) || vehicleIdMap.get(localVehicleId);
        if (!newVehicleId) {
          errors.push(
            `Failed to migrate inspection checklist state for vehicle ${state.vehicleId}`,
          );
          continue;
        }

        await setDoc(
          doc(db, 'inspectionChecklistStates', `${this.userId}_${newVehicleId}`),
          cleanData({
            userId: this.userId,
            vehicleId: newVehicleId,
            checkedItems: state.checkedItems,
            isDeleted: false,
            updatedAt: Timestamp.fromDate(state.updatedAt),
          }),
          { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
        );
        await persistSyncIdentity(
          this.userId,
          'inspectionChecklistState',
          state.vehicleId,
          `${this.userId}_${newVehicleId}`,
        );
      }

      for (const log of localInspectionLogs) {
        const localVehicleId = parseInt(log.vehicleId, 10);
        const newVehicleId = vehicleIdMap.get(log.vehicleId) || vehicleIdMap.get(localVehicleId);
        if (!newVehicleId) {
          errors.push(`Failed to migrate inspection log ${log.id}: vehicle ID not found`);
          continue;
        }

        const remoteLogId = migrationDocumentId(this.userId, 'inspectionLog', log.id);
        // Initial migration is a first-write create under the same Firestore
        // contract as the online provider: server-owned timestamp and immutable
        // create receipt. Keep the operation ID stable across migration retries.
        const createOperationId = `migration_${this.userId}_inspectionLog_${String(log.id)}`.slice(0, 128);
        await setDoc(
          doc(db, 'inspectionLogs', remoteLogId),
          cleanData({
            userId: this.userId,
            vehicleId: newVehicleId,
            vehicleName: log.vehicleName,
            date: Timestamp.fromDate(log.date),
            itemCount: log.itemCount,
            totalItems: log.totalItems,
            isDeleted: false,
            updatedAt: serverTimestamp(),
            createOperationId,
            lastMutationOperationId: createOperationId,
          }),
        );
        await persistSyncIdentity(
          this.userId,
          'inspectionLog',
          log.id,
          migrationDocumentId(this.userId, 'inspectionLog', log.id),
        );
      }

      let docsMigrated = 0;
      for (const docObj of localDocs) {
        try {
          const newVehicleId =
            vehicleIdMap.get(docObj.vehicleId) || vehicleIdMap.get(Number(docObj.vehicleId));
          if (!newVehicleId) {
            errors.push(`Failed to migrate document: vehicle ID not found (${docObj.title})`);
            continue;
          }
          const docRef = doc(
            db,
            'vehicleDocuments',
            migrationDocumentId(this.userId, 'vehicleDocument', docObj.id),
          );
          const existingIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'vehicleDocument', String(docObj.id)])
            .first();
          if (existingIdentity && existingIdentity.remoteId !== docRef.id) {
            throw new Error(`Vehicle Document ${docObj.id} has a conflicting remote identity`);
          }
          // A previously acknowledged mapping is already cloud-owned. Do not
          // overwrite a newer server revision when another entity forces the
          // user through the keep-local migration path again.
          if (existingIdentity?.remoteRevision !== undefined && existingIdentity.remoteRevision > 0) {
            docsMigrated++;
            continue;
          }
          const createOperationId = `migration_${this.userId}_vehicleDocument_${docObj.id}`;
          const remoteRevision = await runTransaction(db, async (transaction) => {
            const existing = await transaction.get(docRef);
            if (existing.exists()) {
              const existingData = existing.data();
              if (
                existingData.userId !== this.userId ||
                existingData.createOperationId !== createOperationId ||
                existingData.isDeleted === true
              ) {
                throw new Error(`Vehicle Document ${docObj.id} already exists without this migration receipt`);
              }
              const revision = existingData.revision ?? 0;
              if (!Number.isSafeInteger(revision) || revision < 0) {
                throw new Error(`Vehicle Document ${docObj.id} has an invalid remote revision`);
              }
              return revision;
            }

            transaction.set(docRef, cleanData({
              userId: this.userId,
              vehicleId: newVehicleId,
              type: docObj.type,
              title: docObj.title,
              provider: docObj.provider,
              policyNumber: docObj.policyNumber,
              issueDate: docObj.issueDate
                ? Timestamp.fromDate(new Date(docObj.issueDate))
                : undefined,
              expiryDate: Timestamp.fromDate(new Date(docObj.expiryDate)),
              cost: docObj.cost,
              currency: docObj.currency,
              notes: docObj.notes,
              receiptPhotos: docObj.receiptPhotos || [],
              createdAt: docObj.createdAt
                ? Timestamp.fromDate(new Date(docObj.createdAt))
                : Timestamp.now(),
              updatedAt: Timestamp.now(),
              revision: 1,
              createOperationId,
              lastMutationOperationId: createOperationId,
              lastMutationRevision: 1,
              isDeleted: false,
            }));
            return 1;
          });
          await persistSyncIdentity(
            this.userId,
            'vehicleDocument',
            docObj.id,
            docRef.id,
            remoteRevision,
          );
          docsMigrated++;
        } catch (error) {
          console.error('Error migrating vehicle document:', docObj, error);
          errors.push(`Failed to migrate document: ${docObj.title}`);
        }
      }

      // Existing device-local Fuel rows are claimed only after explicit user choice.
      // Queue them with deterministic IDs after Vehicle identities have been persisted;
      // the normal account worker owns all subsequent delivery and retry behavior.
      for (const fuelRecord of localFuelRecords) {
        try {
          if (!fuelRecord.id) {
            errors.push('Failed to migrate Fuel record without an ID');
            continue;
          }
          const localVehicleId = Number(fuelRecord.vehicleId);
          const remoteVehicleId =
            vehicleIdMap.get(fuelRecord.vehicleId) ||
            vehicleIdMap.get(localVehicleId) ||
            (await syncIdentityMapTable
              .where('[userId+entityType+localId]')
              .equals([this.userId, 'vehicle', String(localVehicleId)])
              .first())?.remoteId;
          if (!remoteVehicleId) {
            errors.push(`Failed to migrate Fuel record ${fuelRecord.id}: Vehicle identity not found`);
            continue;
          }
          if (!(fuelRecord.date instanceof Date) ||
              !Number.isFinite(fuelRecord.date.getTime()) ||
              !(fuelRecord.createdAt instanceof Date) ||
              !Number.isFinite(fuelRecord.createdAt.getTime()) ||
              !Number.isSafeInteger(fuelRecord.odometer) || fuelRecord.odometer < 0 ||
              !Number.isFinite(fuelRecord.liters) || fuelRecord.liters <= 0 || fuelRecord.liters > 10_000 ||
              (fuelRecord.totalCost !== undefined && (!Number.isFinite(fuelRecord.totalCost) || fuelRecord.totalCost < 0)) ||
              (fuelRecord.notes !== undefined && typeof fuelRecord.notes !== 'string') ||
              typeof fuelRecord.fullTank !== 'boolean') {
            errors.push(`Failed to migrate Fuel record ${fuelRecord.id}: invalid domain data`);
            continue;
          }

          await localDb.transaction(
            'rw',
            [fuelRecordsTable, syncIdentityMapTable, syncOutboxTable],
            async () => {
              const identity = await syncIdentityMapTable
                .where('[userId+entityType+localId]')
                .equals([this.userId, 'fuelRecord', fuelRecord.id])
                .first();
              if (identity && (typeof identity.remoteId !== 'string' || !identity.remoteId.trim())) {
                throw new Error(`Fuel record ${fuelRecord.id} has an invalid remote identity`);
              }
              const remoteId = identity?.remoteId ?? migrationDocumentId(this.userId, 'fuelRecord', fuelRecord.id);
              if (!identity) {
                const timestamp = new Date();
                await syncIdentityMapTable.add({
                  userId: this.userId,
                  entityType: 'fuelRecord',
                  localId: fuelRecord.id,
                  remoteId,
                  createdAt: timestamp,
                  updatedAt: timestamp,
                });
              }

              const existingOperations = await syncOutboxTable
                .where('userId').equals(this.userId)
                .filter((operation) =>
                  operation.entityType === 'fuelRecord' && operation.localId === fuelRecord.id,
                )
                .toArray();
              const blockedOperation = existingOperations.find((operation) => operation.status === 'blocked');
              if (blockedOperation) {
                throw new Error(`Fuel record ${fuelRecord.id} has a blocked migration outbox operation`);
              }
              if (existingOperations.length > 0 || identity?.remoteRevision !== undefined) return;

              await syncOutboxTable.add({
                operationId: `migration_${this.userId}_fuelRecord_${fuelRecord.id}`,
                userId: this.userId,
                entityType: 'fuelRecord',
                localId: fuelRecord.id,
                remoteId,
                operationType: 'create',
                payload: {
                  userId: this.userId,
                  vehicleId: remoteVehicleId,
                  date: fuelRecord.date,
                  odometer: fuelRecord.odometer,
                  liters: fuelRecord.liters,
                  ...(fuelRecord.totalCost !== undefined ? { totalCost: fuelRecord.totalCost } : {}),
                  fullTank: fuelRecord.fullTank,
                  ...(fuelRecord.notes !== undefined ? { notes: fuelRecord.notes } : {}),
                  createdAt: fuelRecord.createdAt,
                },
                dependsOnOperationIds: [],
                createdAt: fuelRecord.createdAt,
                status: 'pending',
                attemptCount: 0,
              });
            },
          );
        } catch (error) {
          console.error('Error queuing Fuel record migration:', fuelRecord, error);
          errors.push(`Failed to migrate Fuel record: ${fuelRecord.id}`);
        }
      }

      // Queue explicitly claimed Parts only after parent Vehicle IDs are known.
      // Quantity is migrated as an absolute initial value; subsequent changes use
      // revision-checked absolute targets rather than replayed increments.
      for (const part of localParts) {
        try {
          if (!part.id || typeof part.name !== 'string' || !part.name.trim() ||
              !Number.isFinite(part.quantity) || part.quantity < 0 ||
              (part.minQuantity !== undefined && (!Number.isFinite(part.minQuantity) || part.minQuantity < 0)) ||
              (part.cost !== undefined && (!Number.isFinite(part.cost) || part.cost < 0)) ||
              !(part.createdAt instanceof Date) || !Number.isFinite(part.createdAt.getTime()) ||
              !(part.updatedAt instanceof Date) || !Number.isFinite(part.updatedAt.getTime())) {
            errors.push(`Failed to migrate Part ${part.id}: invalid domain data`);
            continue;
          }
          let remoteVehicleId: string | undefined;
          if (part.vehicleId) {
            const localVehicleId = Number(part.vehicleId);
            remoteVehicleId =
              vehicleIdMap.get(part.vehicleId) ||
              vehicleIdMap.get(localVehicleId) ||
              (await syncIdentityMapTable
                .where('[userId+entityType+localId]')
                .equals([this.userId, 'vehicle', String(localVehicleId)])
                .first())?.remoteId;
            if (!remoteVehicleId) {
              errors.push(`Failed to migrate Part ${part.id}: Vehicle identity not found`);
              continue;
            }
          }

          await localDb.transaction(
            'rw',
            [partsTable, syncIdentityMapTable, syncOutboxTable],
            async () => {
              const identity = await syncIdentityMapTable
                .where('[userId+entityType+localId]')
                .equals([this.userId, 'part', part.id])
                .first();
              if (identity && (typeof identity.remoteId !== 'string' || !identity.remoteId.trim())) {
                throw new Error(`Part ${part.id} has an invalid remote identity`);
              }
              const remoteId = identity?.remoteId ?? migrationDocumentId(this.userId, 'part', part.id);
              const existingOperations = await syncOutboxTable
                .where('userId').equals(this.userId)
                .filter((operation) =>
                  operation.entityType === 'part' && operation.localId === part.id,
                )
                .toArray();
              const blockedOperation = existingOperations.find((operation) => operation.status === 'blocked');
              if (blockedOperation) {
                throw new Error(`Part ${part.id} has a blocked migration outbox operation`);
              }
              if (existingOperations.length > 0) return;
              if (identity?.remoteRevision !== undefined) return;
              if (!identity) {
                const timestamp = new Date();
                await syncIdentityMapTable.add({
                  userId: this.userId,
                  entityType: 'part',
                  localId: part.id,
                  remoteId,
                  createdAt: timestamp,
                  updatedAt: timestamp,
                });
              }
              await partsTable.update(part.id, { syncRevision: 1 });
              await syncOutboxTable.add({
                operationId: `migration_${this.userId}_part_${part.id}`,
                userId: this.userId,
                entityType: 'part',
                localId: part.id,
                remoteId,
                operationType: 'create',
                payload: {
                  userId: this.userId,
                  ...(remoteVehicleId ? { vehicleId: remoteVehicleId } : {}),
                  name: part.name,
                  ...(part.partNumber !== undefined ? { partNumber: part.partNumber } : {}),
                  quantity: part.quantity,
                  ...(part.minQuantity !== undefined ? { minQuantity: part.minQuantity } : {}),
                  ...(part.purchaseDate !== undefined ? { purchaseDate: part.purchaseDate } : {}),
                  ...(part.cost !== undefined ? { cost: part.cost } : {}),
                  ...(part.notes !== undefined ? { notes: part.notes } : {}),
                  createdAt: part.createdAt,
                  updatedAt: part.updatedAt,
                },
                baseRevision: 0,
                dependsOnOperationIds: [],
                createdAt: part.createdAt,
                status: 'pending',
                attemptCount: 0,
              });
            },
          );
        } catch (error) {
          console.error('Error queuing Part migration:', part, error);
          errors.push(`Failed to migrate Part: ${part.id}`);
        }
      }

      // Explicitly claimed legacy oil changes retain their original collection and
      // numeric Dexie IDs. They are queued, never converted into Maintenance Records.
      for (const oilChange of localOilChanges) {
        try {
          if (!oilChange.id || !Number.isSafeInteger(oilChange.id) ||
              !(oilChange.date instanceof Date) || !Number.isFinite(oilChange.date.getTime()) ||
              !(oilChange.createdAt instanceof Date) || !Number.isFinite(oilChange.createdAt.getTime()) ||
              !Number.isSafeInteger(oilChange.odometer) || oilChange.odometer < 0 ||
              (oilChange.notes !== undefined && typeof oilChange.notes !== 'string')) {
            errors.push(`Failed to migrate legacy Oil Change ${oilChange.id}: invalid domain data`);
            continue;
          }
          const localVehicleId = oilChange.vehicleId;
          const remoteVehicleId =
            vehicleIdMap.get(String(localVehicleId)) ||
            vehicleIdMap.get(localVehicleId) ||
            (await syncIdentityMapTable
              .where('[userId+entityType+localId]')
              .equals([this.userId, 'vehicle', String(localVehicleId)])
              .first())?.remoteId;
          if (!remoteVehicleId) {
            errors.push(`Failed to migrate legacy Oil Change ${oilChange.id}: Vehicle identity not found`);
            continue;
          }

          const localId = String(oilChange.id);
          await localDb.transaction(
            'rw',
            [oilChangesTable, syncIdentityMapTable, syncOutboxTable],
            async () => {
              const identity = await syncIdentityMapTable
                .where('[userId+entityType+localId]')
                .equals([this.userId, 'oilChange', localId])
                .first();
              if (identity && (!identity.remoteId || !identity.remoteId.trim())) {
                throw new Error(`Legacy Oil Change ${localId} has an invalid remote identity`);
              }
              const existingOperations = await syncOutboxTable
                .where('userId').equals(this.userId)
                .filter((operation) =>
                  operation.entityType === 'oilChange' && operation.localId === localId,
                )
                .toArray();
              const blockedOperation = existingOperations.find((operation) => operation.status === 'blocked');
              if (blockedOperation) {
                throw new Error(`Legacy Oil Change ${localId} has a blocked migration outbox operation`);
              }
              if (existingOperations.length > 0) {
                if (!identity) {
                  throw new Error(`Legacy Oil Change ${localId} has outbox history but no identity-map entry`);
                }
                return;
              }
              if (identity?.remoteRevision !== undefined) return;
              const timestamp = new Date();
              const remoteId = identity?.remoteId ?? `legacy_${this.userId}_oilChange_${crypto.randomUUID()}`;
              if (!identity) {
                await syncIdentityMapTable.add({
                  userId: this.userId,
                  entityType: 'oilChange',
                  localId,
                  remoteId,
                  createdAt: timestamp,
                  updatedAt: timestamp,
                });
              }
              await oilChangesTable.update(oilChange.id!, { syncRevision: 1 });
              await syncOutboxTable.add({
                operationId: `migration_${this.userId}_oilChange_${localId}`,
                userId: this.userId,
                entityType: 'oilChange',
                localId,
                remoteId,
                operationType: 'create',
                payload: {
                  userId: this.userId,
                  vehicleId: remoteVehicleId,
                  date: oilChange.date,
                  odometer: oilChange.odometer,
                  ...(oilChange.notes !== undefined ? { notes: oilChange.notes } : {}),
                  createdAt: oilChange.createdAt,
                },
                baseRevision: 0,
                dependsOnOperationIds: [],
                createdAt: oilChange.createdAt,
                status: 'pending',
                attemptCount: 0,
              });
            },
          );
        } catch (error) {
          console.error('Error queuing legacy Oil Change migration:', oilChange, error);
          errors.push(`Failed to migrate legacy Oil Change: ${oilChange.id}`);
        }
      }

      // Never mark a partial migration as complete. Deterministic IDs make retries safe.
      if (errors.length === 0) {
        localStorage.setItem(`migration_completed_${this.userId}`, 'true');
        localStorage.setItem(`last_sync_${this.userId}`, Date.now().toString());
      }

      console.log(
        `Migration complete: ${vehiclesMigrated} vehicles, ${recordsMigrated} records, ${typesMigrated} types, ${docsMigrated} documents`,
      );

      return {
        success: errors.length === 0,
        vehiclesMigrated,
        recordsMigrated,
        typesMigrated,
        docsMigrated,
        errors,
      };
    } catch (error) {
      console.error('Migration failed:', error);
      errors.push('Migration failed: ' + (error as Error).message);
      return {
        success: false,
        vehiclesMigrated,
        recordsMigrated,
        typesMigrated,
        docsMigrated: 0,
        errors,
      };
    }
  
}); }

  /**
   * Step 3: Clear local data after successful migration
   */
  private async clearLocalDataWithinTransaction(): Promise<void> {
    const belongsToThisAccount = (record: { userId?: string }) => this.isOwnedLocalRecord(record);
    await vehiclesTable.toCollection().filter(belongsToThisAccount).delete();
    await oilChangesTable.toCollection().filter(belongsToThisAccount).delete();
    await maintenanceRecordsTable.toCollection().filter(belongsToThisAccount).delete();
    await fuelRecordsTable.toCollection().filter(belongsToThisAccount).delete();
    await partsTable.toCollection().filter(belongsToThisAccount).delete();
    await inspectionChecklistStatesTable.toCollection().filter(belongsToThisAccount).delete();
    await inspectionLogsTable.toCollection().filter(belongsToThisAccount).delete();
    await vehicleDocumentsTable.toCollection().filter(belongsToThisAccount).delete();
    await reminderTypesTable
      .toCollection()
      .filter((type) => type.isCustom && belongsToThisAccount(type))
      .delete();
    await syncIdentityMapTable.where('userId').equals(this.userId).delete();
    console.log('Local data cleared for the active account');
  }

  /**
   * Clears the active account's materialized cache only when no local intent
   * is waiting for remote acknowledgement. Keep the guard and deletion in one
   * Dexie transaction so a concurrent writer cannot enqueue between them.
   */
  async clearLocalData(): Promise<void> { return withIndexedDbExclusiveLock('clearLocalData', async () => {
    await localDb.transaction(
      'rw',
      [
        vehiclesTable,
        oilChangesTable,
        maintenanceRecordsTable,
        fuelRecordsTable,
        partsTable,
        reminderTypesTable,
        inspectionChecklistStatesTable,
        inspectionLogsTable,
        vehicleDocumentsTable,
        syncIdentityMapTable,
        syncOutboxTable,
      ],
      async () => {
        const pendingOperations = await syncOutboxTable
          .where('userId')
          .equals(this.userId)
          .filter((operation) => operation.status !== 'acknowledged')
          .count();
        if (pendingOperations > 0) {
          throw new Error(
            `Cannot clear the local cache while ${pendingOperations} sync operation(s) are pending.`,
          );
        }
        await this.clearLocalDataWithinTransaction();
      },
    );
  
}); }

  /**
   * Step 4: Download cloud data to local cache
   */
  async downloadCloudDataToLocal(): Promise<void> {
    try {
      const userDocs = (collectionName: string) =>
        getDocsFromServer(query(collection(db, collectionName), where('userId', '==', this.userId)));
      const [
        vehiclesSnapshot,
        oilChangesSnapshot,
        recordsSnapshot,
        fuelRecordsSnapshot,
        partsSnapshot,
        typesSnapshot,
        inspectionStatesSnapshot,
        inspectionLogsSnapshot,
        docsSnapshot,
      ] = await Promise.all([
        userDocs('vehicles'),
        userDocs('oilChanges'),
        userDocs('maintenanceRecords'),
        userDocs('fuelRecords'),
        userDocs('parts'),
        userDocs('reminderTypes'),
        userDocs('inspectionChecklistStates'),
        userDocs('inspectionLogs'),
        userDocs('vehicleDocuments'),
      ]);

      // Network reads happen before taking the exclusive IndexedDB lock. Local
      // mutations can continue while Firestore responds; once the lock is acquired,
      // the outbox guard below rejects replacement if any durable intent was created.
      await withIndexedDbExclusiveLock('downloadCloudDataToLocal', async () => {
      // Replace the local cache atomically. If any write fails, Dexie rolls back the
      // clears and all preceding writes, preserving the previous local dataset.
      await localDb.transaction(
        'rw',
        [
          vehiclesTable,
          oilChangesTable,
          maintenanceRecordsTable,
          fuelRecordsTable,
          partsTable,
          reminderTypesTable,
          inspectionChecklistStatesTable,
          inspectionLogsTable,
          vehicleDocumentsTable,
          syncIdentityMapTable,
          syncOutboxTable,
        ],
        async () => {
          const pendingOperations = await syncOutboxTable
            .where('userId')
            .equals(this.userId)
            .filter((operation) => operation.status !== 'acknowledged')
            .count();
          if (pendingOperations > 0) {
            throw new Error(
              `Cannot replace the local cache while ${pendingOperations} Vehicle or related sync operation(s) are pending.`,
            );
          }
          await this.clearLocalDataWithinTransaction();

          const vehicleIdMap = new Map<string, number>();
          const reminderTypeIdMap = new Map<string, string>();

          // Download custom types. reminderTypes uses an auto-incrementing local
          // primary key (++id), so a Firestore string document ID cannot be inserted
          // as its local key. Keep a cloud-to-local map and remap references below.
          for (const docSnap of typesSnapshot.docs) {
            const data = docSnap.data();
            const localTypeId = await reminderTypesTable.add({
              userId: this.userId,
              name: data.name,
              icon: data.icon,
              isCustom: true,
              vehicleId: data.vehicleId, // Remapped after vehicles are downloaded.
              defaultIntervalKm: data.defaultIntervalKm,
              defaultIntervalDays: data.defaultIntervalDays,
            });
            reminderTypeIdMap.set(docSnap.id, String(localTypeId));
            await syncIdentityMapTable.add({
              userId: this.userId,
              entityType: 'reminderType',
              localId: String(localTypeId),
              remoteId: docSnap.id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }

          // Download vehicles
          for (const docSnap of vehiclesSnapshot.docs) {
            const data = docSnap.data();
            const localId = await vehiclesTable.add(
              mapFirestoreVehicleToLocal(data, this.userId, reminderTypeIdMap),
            );
            const numericLocalId = Number(localId);
            if (!Number.isSafeInteger(numericLocalId) || numericLocalId <= 0) {
              throw new Error(`Invalid local vehicle ID created for cloud vehicle ${docSnap.id}`);
            }
            vehicleIdMap.set(docSnap.id, numericLocalId);
            await syncIdentityMapTable.add({
              userId: this.userId,
              entityType: 'vehicle',
              localId: String(numericLocalId),
              remoteId: docSnap.id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }

          // Download maintenance records
          for (const docSnap of recordsSnapshot.docs) {
            const data = docSnap.data();
            if (data.isDeleted === true) continue;
            const remoteRevision = data.revision ?? 0;
            if (!Number.isSafeInteger(remoteRevision) || remoteRevision < 0) {
              throw new Error(`Maintenance record ${docSnap.id} has an invalid revision`);
            }
            const localVehicleId = vehicleIdMap.get(data.vehicleId);
            if (!localVehicleId) {
              throw new Error(
                `Maintenance record ${docSnap.id} references missing vehicle ${data.vehicleId}`,
              );
            }

            const localMaintenanceRecordId = await maintenanceRecordsTable.add({
              userId: this.userId,
              vehicleId: localVehicleId,
              reminderTypeId: reminderTypeIdMap.get(data.reminderTypeId) || data.reminderTypeId,
              date: data.date?.toDate() || new Date(),
              odometer: data.odometer,
              cost: data.cost,
              currency: data.currency,
              serviceProviderName: data.serviceProviderName,
              serviceProviderPhone: data.serviceProviderPhone,
              serviceProviderAddress: data.serviceProviderAddress,
              warrantyUntilDate: data.warrantyUntilDate?.toDate(),
              warrantyUntilOdometer: data.warrantyUntilOdometer,
              notes: data.notes,
              receiptPhotos: data.receiptPhotos || [],
              syncRevision: remoteRevision,
              createdAt: data.createdAt?.toDate() || new Date(),
            });
            await syncIdentityMapTable.add({
              userId: this.userId,
              entityType: 'maintenanceRecord',
              localId: String(localMaintenanceRecordId),
              remoteId: docSnap.id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }

          for (const docSnap of inspectionStatesSnapshot.docs) {
            const data = docSnap.data();
            // Tombstones represent an absent checklist; never materialize their
            // retained metadata or prior checked-items into a fresh local cache.
            if (data.isDeleted === true) continue;
            const localVehicleId = vehicleIdMap.get(data.vehicleId);
            if (!localVehicleId) {
              throw new Error(
                `Inspection checklist state ${docSnap.id} references missing vehicle ${data.vehicleId}`,
              );
            }

            await inspectionChecklistStatesTable.put({
              userId: this.userId,
              vehicleId: localVehicleId.toString(),
              checkedItems: data.checkedItems || {},
              updatedAt: data.updatedAt?.toDate() || new Date(),
            });
            await syncIdentityMapTable.add({
              userId: this.userId,
              entityType: 'inspectionChecklistState',
              localId: localVehicleId.toString(),
              remoteId: docSnap.id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }

          for (const docSnap of inspectionLogsSnapshot.docs) {
            const data = docSnap.data();
            const localVehicleId = vehicleIdMap.get(data.vehicleId);
            if (!localVehicleId) {
              throw new Error(
                `Inspection log ${docSnap.id} references missing vehicle ${data.vehicleId}`,
              );
            }

            await inspectionLogsTable.put({
              id: docSnap.id,
              userId: this.userId,
              vehicleId: localVehicleId.toString(),
              vehicleName: data.vehicleName,
              date: data.date?.toDate() || new Date(),
              itemCount: data.itemCount,
              totalItems: data.totalItems,
            });
            await syncIdentityMapTable.add({
              userId: this.userId,
              entityType: 'inspectionLog',
              localId: docSnap.id,
              remoteId: docSnap.id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }

          // Fix vehicleId in local reminderTypes after downloading vehicles
          const localTypes = (await reminderTypesTable.toArray()).filter(
            (t) => t.isCustom && this.isOwnedLocalRecord(t),
          );
          for (const type of localTypes) {
            if (
              type.vehicleId &&
              typeof type.vehicleId === 'string' &&
              vehicleIdMap.has(type.vehicleId)
            ) {
              await reminderTypesTable.update(type.id!, {
                vehicleId: vehicleIdMap.get(type.vehicleId),
              });
            }
          }

          for (const docSnap of docsSnapshot.docs) {
            const data = docSnap.data();
            const createdAt = data.createdAt?.toDate() || new Date();
            const updatedAt = data.updatedAt?.toDate() || new Date();
            const remoteRevision = data.revision ?? 0;
            if (!Number.isSafeInteger(remoteRevision) || remoteRevision < 0) {
              throw new Error(`Vehicle Document ${docSnap.id} has an invalid revision`);
            }

            // Vehicle Documents use soft-delete tombstones. Never materialize a
            // tombstone as an active local row during full-cache replacement.
            // Keep its identity watermark so an older active snapshot cannot
            // resurrect the document before the live snapshot listener runs.
            if (data.isDeleted === true) {
              await syncIdentityMapTable.add({
                userId: this.userId,
                entityType: 'vehicleDocument',
                localId: docSnap.id,
                remoteId: docSnap.id,
                remoteRevision,
                remoteDeleted: true,
                createdAt,
                updatedAt,
              });
              continue;
            }

            const localVehicleId = vehicleIdMap.get(data.vehicleId);
            if (!localVehicleId) {
              throw new Error(
                `Vehicle document ${docSnap.id} references missing vehicle ${data.vehicleId}`,
              );
            }
            await vehicleDocumentsTable.put({
              id: docSnap.id,
              userId: this.userId,
              vehicleId: localVehicleId.toString(),
              type: data.type,
              title: data.title,
              provider: data.provider,
              policyNumber: data.policyNumber,
              issueDate: data.issueDate?.toDate(),
              expiryDate: data.expiryDate?.toDate() || new Date(),
              cost: data.cost,
              currency: data.currency,
              notes: data.notes,
              receiptPhotos: data.receiptPhotos || [],
              createdAt,
              updatedAt,
            });
            await syncIdentityMapTable.add({
              userId: this.userId,
              entityType: 'vehicleDocument',
              localId: docSnap.id,
              remoteId: docSnap.id,
              remoteRevision,
              remoteDeleted: false,
              createdAt,
              updatedAt,
            });
          }

          // Reconcile all entity snapshots inside the same outer Dexie transaction.
          // The reconcilers use nested transactions over subsets of these tables;
          // Dexie joins them to this transaction so any failure rolls back the
          // complete cache replacement instead of publishing a partial account view.
          await reconcileFuelRecordSnapshots(
            this.userId,
            fuelRecordsSnapshot.docs.map((docSnap) => ({
              id: docSnap.id,
              data: docSnap.data(),
            })),
          );
          await reconcilePartSnapshots(
            this.userId,
            partsSnapshot.docs.map((docSnap) => ({
              id: docSnap.id,
              data: docSnap.data(),
            })),
          );
          await reconcileOilChangeSnapshots(
            this.userId,
            oilChangesSnapshot.docs.map((docSnap) => ({
              id: docSnap.id,
              data: docSnap.data(),
            })),
          );
        },
      );
      });

      localStorage.setItem(`last_sync_${this.userId}`, Date.now().toString());
      console.log('Cloud data downloaded to local cache');
    } catch (error) {
      console.error('Error downloading cloud data:', error);
      throw error;
    }
  }

  /**
   * Step 5: Handle user's choice when both local and cloud data exist
   */
  async handleDataConflict(userChoice: 'keep-local' | 'keep-cloud' | 'merge'): Promise<void> {
    switch (userChoice) {
      case 'keep-local': {
        await this.claimUnclaimedLocalData();
        const result = await this.performInitialMigration();
        if (!result.success) {
          throw new Error(`Local migration incomplete: ${result.errors.join('; ')}`);
        }
        return;
      }

      case 'keep-cloud':
        await this.downloadCloudDataToLocal();
        // Keep the choice available on a future sign-in if legacy device rows
        // were deliberately preserved instead of being claimed or deleted.
        if (await this.hasUnclaimedLocalData()) {
          localStorage.removeItem(`migration_completed_${this.userId}`);
        } else {
          localStorage.setItem(`migration_completed_${this.userId}`, 'true');
        }
        return;

      case 'merge':
        throw new Error('Merge is unavailable until all related records can be reconciled safely.');
    }
  }
}

/**
 * Helper function to orchestrate the entire sync process
 */
export async function performUserSignInSync(user: AuthUser): Promise<{
  needsUserInput: boolean;
  syncStatus?: SyncStatus;
  migrationResult?: {
    success: boolean;
    vehiclesMigrated: number;
    recordsMigrated: number;
    typesMigrated: number;
    docsMigrated: number;
    errors: string[];
  };
}> {
  const syncService = new SyncService(user.uid);

  // A completed migration with no unclaimed sync-supported rows needs no
  // ownership rewrite. In particular, do not let an unrelated pending outbox
  // operation block a returning account from becoming sync-ready after reload.
  // claimLegacyDataForReturningAccount performs a guarded rewrite and correctly
  // refuses to run while pending intent exists, so it belongs after this fast path.
  if (
    localStorage.getItem(`migration_completed_${user.uid}`) === 'true' &&
    !(await syncService.hasUnclaimedLocalData())
  ) {
    console.log('Migration already completed, using cloud data');
    return { needsUserInput: false };
  }

  // Schema v11 marks pre-existing rows as device-local. Only attempt ownership
  // recovery when there is legacy data that actually needs that transition.
  await syncService.claimLegacyDataForReturningAccount();
  const status = await syncService.checkSyncStatus();

  console.log('Sync status:', status);

  // Unclaimed legacy rows must never be silently attributed to the current account.
  // Ask the user even when the cloud is empty so claiming is an explicit choice.
  if (status.hasUnclaimedLocalData) {
    return { needsUserInput: true, syncStatus: status };
  }

  // Case 2: No account-owned local data - download from cloud (if any)
  if (!status.hasLocalData) {
    console.log('No local data, downloading from cloud');
    if (status.hasCloudData) {
      await syncService.downloadCloudDataToLocal();
    }
    localStorage.setItem(`migration_completed_${user.uid}`, 'true');
    return {
      needsUserInput: false,
      syncStatus: status,
    };
  }

  // Case 3: Has local data but no cloud data - migrate to cloud
  if (status.hasLocalData && !status.hasCloudData) {
    console.log('Has local data, no cloud data - migrating to cloud');
    const result = await syncService.performInitialMigration();
    return {
      needsUserInput: false,
      syncStatus: status,
      migrationResult: result,
    };
  }

  // Case 4: Both local and cloud data exist - need user input
  console.log('Both local and cloud data exist - need user choice');
  return {
    needsUserInput: true,
    syncStatus: status,
  };
}
