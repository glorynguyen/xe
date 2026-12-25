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
  getDocs,
  getDoc,
  writeBatch,
  doc,
  setDoc,
  query,
  where,
  limit,
  Timestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import { cleanData } from '../utils/cleanData';
import { mapFirestoreVehicleToLocal, mapLocalVehicleToFirestore } from '../utils/vehicleSyncMapper';
import localDb from './localDb';

function firestoreDateMillis(value: unknown): number | undefined {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (value && typeof value === 'object' && 'toDate' in value) {
    const toDate = (value as { toDate?: () => Date }).toDate;
    if (typeof toDate === 'function') {
      const parsed = toDate.call(value).getTime();
      return Number.isFinite(parsed) ? parsed : undefined;
    }
  }
  return undefined;
}

function migrationDocumentId(userId: string, entity: string, localId: string | number): string {
  // A deterministic document ID makes retrying a partially completed migration idempotent.
  return `legacy_${userId}_${entity}_${encodeURIComponent(String(localId))}`;
}

async function persistSyncIdentity(
  userId: string,
  entityType: 'vehicle' | 'reminderType',
  localId: string | number,
  remoteId: string,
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
    return;
  }
  const now = new Date();
  await syncIdentityMapTable.add({
    userId,
    entityType,
    localId: String(localId),
    remoteId,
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

  async hasUnclaimedLocalData(): Promise<boolean> {
    // Only records supported by account sync require an ownership decision.
    // Legacy oil changes, fuel records and parts are intentionally device-local
    // and must not force returning users through the conflict screen.
    const records = await Promise.all([
      vehiclesTable.toArray(),
      maintenanceRecordsTable.toArray(),
      reminderTypesTable.toArray().then((types) => types.filter((type) => type.isCustom)),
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
  private async claimUnclaimedLocalData(): Promise<void> {
    const claim = async <T extends { userId?: string }>(
      table: Table<T>,
      predicate: (record: T) => boolean = this.isUnclaimedLocalRecord,
    ) => {
      await table.toCollection().filter(predicate).modify((record) => {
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
      ],
      async () => {
        await Promise.all([
          claim(vehiclesTable),
          claim(oilChangesTable),
          claim(maintenanceRecordsTable),
          claim(fuelRecordsTable),
          claim(partsTable),
          claim(inspectionChecklistStatesTable),
          claim(inspectionLogsTable),
          claim(vehicleDocumentsTable),
          claim(reminderTypesTable, (record: { userId?: string; isCustom?: boolean }) =>
            Boolean(record.isCustom) && this.isUnclaimedLocalRecord(record),
          ),
        ]);
      },
    );
  }

  /**
   * Recover legacy rows for a returning account after schema v11 assigned
   * unscoped rows to the device-local owner. We only do this when this account
   * has a completed migration marker and no other account has one, which is
   * evidence that the pre-v11 device data belonged to this account.
   *
   * Device-local tables (legacy oil changes, fuel and parts) are deliberately
   * excluded and remain on this device.
   */
  async claimLegacyDataForReturningAccount(): Promise<boolean> {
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
      await table.toCollection().filter(predicate).modify((record) => {
        record.userId = this.userId;
      });
    };

    await localDb.transaction(
      'rw',
      [
        vehiclesTable,
        maintenanceRecordsTable,
        reminderTypesTable,
        inspectionChecklistStatesTable,
        inspectionLogsTable,
        vehicleDocumentsTable,
      ],
      async () => {
        await Promise.all([
          claim(vehiclesTable),
          claim(maintenanceRecordsTable),
          claim(
            reminderTypesTable,
            (record) => Boolean((record as { isCustom?: boolean }).isCustom) &&
              this.isUnclaimedLocalRecord(record),
          ),
          claim(inspectionChecklistStatesTable),
          claim(inspectionLogsTable),
          claim(vehicleDocumentsTable),
        ]);
      },
    );

    return true;
  }

  /**
   * Backfill only identities whose deterministic legacy migration document can
   * be verified in Firestore. Never infer a cloud ID from mutable Vehicle fields.
   *
   * Older cache downloads may have lost their original cloud IDs; those records
   * deliberately remain unmapped until a separate, lossless reconciliation path
   * exists.
   */
  async backfillLegacyVehicleIdentities(): Promise<{ backfilled: number; skipped: number }> {
    const localVehicles = (await vehiclesTable.toArray()).filter(
      (vehicle) => this.isOwnedLocalRecord(vehicle) &&
        typeof vehicle.id === 'number' &&
        Number.isSafeInteger(vehicle.id) &&
        vehicle.id > 0,
    );
    let backfilled = 0;
    let skipped = 0;

    for (const vehicle of localVehicles) {
      const localId = String(vehicle.id);
      const existing = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([this.userId, 'vehicle', localId])
        .first();
      if (existing) continue;

      const expectedRemoteId = migrationDocumentId(this.userId, 'vehicle', localId);
      try {
        const remoteSnapshot = await getDoc(doc(db, 'vehicles', expectedRemoteId));
        if (!remoteSnapshot.exists()) {
          skipped++;
          continue;
        }
        const remoteData = remoteSnapshot.data();
        const localCreatedAt = firestoreDateMillis(vehicle.createdAt);
        const remoteCreatedAt = firestoreDateMillis(remoteData.createdAt);
        if (
          remoteData.userId !== this.userId ||
          localCreatedAt === undefined ||
          remoteCreatedAt !== localCreatedAt
        ) {
          // The deterministic ID and account owner are not enough if a local
          // database was recreated and its auto-increment IDs were reused.
          skipped++;
          continue;
        }

        const mappingPersisted = await localDb.transaction(
          'rw',
          [vehiclesTable, syncIdentityMapTable, syncOutboxTable],
          async () => {
            const currentVehicle = await vehiclesTable.get(vehicle.id!);
            if (!currentVehicle || !this.isOwnedLocalRecord(currentVehicle)) return false;

            // The local row may have been deleted and its auto-increment ID reused
            // while the Firestore read was in flight. Revalidate the same snapshot
            // fingerprint inside the transaction before installing the mapping.
            if (firestoreDateMillis(currentVehicle.createdAt) !== localCreatedAt) return false;

            // Re-check inside the transaction so a concurrent backfill or
            // account-scoped mutation cannot install a conflicting mapping.
            await persistSyncIdentity(
              this.userId,
              'vehicle',
              vehicle.id!,
              expectedRemoteId,
            );
            return true;
          },
        );
        if (mappingPersisted) backfilled++;
        else skipped++;
      } catch (error) {
        // Sign-in should remain usable while offline. The provider continues
        // to fail closed for this Vehicle until a verified mapping is available.
        console.warn(
          `Could not backfill legacy Vehicle identity for local ID ${localId}; leaving it unmapped.`,
          error,
        );
        skipped++;
      }
    }

    return { backfilled, skipped };
  }

  /**
   * Step 1: Check sync status - determine what data exists where
   */
  async checkSyncStatus(): Promise<SyncStatus> {
    const [
      localVehicles,
      localRecords,
      allLocalTypes,
      localInspectionStates,
      localInspectionLogs,
      localDocs,
    ] = await Promise.all([
      vehiclesTable.toArray().then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      maintenanceRecordsTable.toArray().then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      reminderTypesTable.toArray().then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      inspectionChecklistStatesTable.toArray().then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      inspectionLogsTable.toArray().then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
      vehicleDocumentsTable.toArray().then((records) => records.filter((record) => this.isOwnedLocalRecord(record))),
    ]);
    const localTypes = allLocalTypes.filter((t) => t.isCustom && this.isOwnedLocalRecord(t));
    const hasUnclaimedLocalData = await this.hasUnclaimedLocalData();

    // Only existence matters here, so fetch at most one doc per collection, in parallel.
    const hasCloudDocs = (collectionName: string) =>
      getDocs(query(collection(db, collectionName), where('userId', '==', this.userId), limit(1)));
    const [
      cloudVehicles,
      cloudRecords,
      cloudTypes,
      cloudInspectionStates,
      cloudInspectionLogs,
      cloudDocs,
    ] = await Promise.all([
      hasCloudDocs('vehicles'),
      hasCloudDocs('maintenanceRecords'),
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
        localRecords.length > 0 ||
        localTypes.length > 0 ||
        localInspectionStates.length > 0 ||
        localInspectionLogs.length > 0 ||
        localDocs.length > 0,
      hasUnclaimedLocalData,
      hasCloudData:
        !cloudVehicles.empty ||
        !cloudRecords.empty ||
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
  }> {
    const errors: string[] = [];
    let vehiclesMigrated = 0;
    let recordsMigrated = 0;
    let typesMigrated = 0;

    try {
      const pendingOperations = await syncOutboxTable
        .where('userId')
        .equals(this.userId)
        .filter((operation) => operation.status !== 'acknowledged')
        .count();
      if (pendingOperations > 0) {
        throw new Error(
          `Cannot run the initial migration while ${pendingOperations} sync operation(s) are pending; replay or reconcile them first.`,
        );
      }

      // Get all local data
      const localVehicles = (await vehiclesTable.toArray()).filter((record) => this.isOwnedLocalRecord(record));
      const localRecords = (await maintenanceRecordsTable.toArray()).filter((record) => this.isOwnedLocalRecord(record));
      const localTypes = (await reminderTypesTable.toArray()).filter((t) => t.isCustom && this.isOwnedLocalRecord(t));
      const localInspectionStates = (await inspectionChecklistStatesTable.toArray()).filter((record) => this.isOwnedLocalRecord(record));
      const localInspectionLogs = (await inspectionLogsTable.toArray()).filter((record) => this.isOwnedLocalRecord(record));
      const localDocs = (await vehicleDocumentsTable.toArray()).filter((record) => this.isOwnedLocalRecord(record));

      console.log(
        `Starting migration: ${localVehicles.length} vehicles, ${localRecords.length} maintenance records, ${localTypes.length} custom types, ${localDocs.length} documents`,
      );

      // Create a map to track old ID -> new Firebase ID
      const vehicleIdMap = new Map<number | string, string>();
      const typeIdMap = new Map<string, string>();

      // Migrate custom reminder types first
      for (const type of localTypes) {
        try {
          if (type.id == null) {
            errors.push(`Failed to migrate reminder type without an ID: ${type.name}`);
            continue;
          }
          const typeRef = doc(
            db,
            'reminderTypes',
            migrationDocumentId(this.userId, 'reminderType', type.id),
          );
          const newTypeId = typeRef.id;

          // Map old vehicleId if it exists
          if (type.vehicleId) {
            // We'll handle this mapping later or just use the old ID if it's already a string?
            // Actually, local vehicle IDs are numbers. We haven't migrated vehicles yet.
            // This is a circular dependency if we want to map vehicleId.
          }

          await setDoc(
            typeRef,
            cleanData({
              userId: this.userId,
              name: type.name,
              icon: type.icon,
              isCustom: true,
              vehicleId: type.vehicleId, // Will fix mapping in a second pass if needed, but for now just move it
              defaultIntervalKm: type.defaultIntervalKm,
              defaultIntervalDays: type.defaultIntervalDays,
              createdAt: new Date(),
            }),
          );

          if (type.id) {
            typeIdMap.set(type.id, newTypeId);
            await persistSyncIdentity(this.userId, 'reminderType', type.id, newTypeId);
          }
          typesMigrated++;
        } catch (error) {
          console.error('Error migrating reminder type:', type, error);
          errors.push(`Failed to migrate reminder type: ${type.name}`);
        }
      }

      // Migrate vehicles next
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
              const newTypeId = typeIdMap.get(oldTypeId) || oldTypeId;
              newReminderIntervals[newTypeId] = interval;
            }
          }

          await setDoc(
            vehicleRef,
            cleanData(mapLocalVehicleToFirestore(
              vehicle,
              this.userId,
              newReminderIntervals,
            )),
          );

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

      // Second pass for custom types: update only the types from this migration.
      for (const type of localTypes) {
        const migratedTypeId = type.id ? typeIdMap.get(type.id) : undefined;
        const localVehicleId = type.vehicleId;
        if (!migratedTypeId || localVehicleId == null) continue;
        const newVehicleId =
          vehicleIdMap.get(localVehicleId) || vehicleIdMap.get(Number(localVehicleId));
        if (!newVehicleId) {
          errors.push(`Failed to link reminder type to vehicle: ${type.name}`);
          continue;
        }
        await setDoc(
          doc(db, 'reminderTypes', migratedTypeId),
          { vehicleId: newVehicleId },
          { merge: true },
        );
      }

      // Firestore accepts at most 500 writes per batch. Leave headroom for
      // future migration metadata and commit deterministic chunks for safe retries.
      let batch = writeBatch(db);
      let writesInBatch = 0;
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
          const newTypeId = typeIdMap.get(record.reminderTypeId) || record.reminderTypeId;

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
              notes: record.notes,
              receiptPhotos: record.receiptPhotos || [],
              createdAt: record.createdAt,
            }),
          );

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
          batch = writeBatch(db);
          writesInBatch = 0;
        }
      }

      // Commit the final partial chunk. Deterministic IDs make retries idempotent.
      if (writesInBatch > 0) {
        await batch.commit();
      }

      for (const state of localInspectionStates) {
        const localVehicleId = parseInt(state.vehicleId, 10);
        const newVehicleId = vehicleIdMap.get(state.vehicleId) || vehicleIdMap.get(localVehicleId);
        if (!newVehicleId) {
          errors.push(`Failed to migrate inspection checklist state for vehicle ${state.vehicleId}`);
          continue;
        }

        await setDoc(
          doc(db, 'inspectionChecklistStates', `${this.userId}_${newVehicleId}`),
          cleanData({
            userId: this.userId,
            vehicleId: newVehicleId,
            checkedItems: state.checkedItems,
            updatedAt: Timestamp.fromDate(state.updatedAt),
          }),
        );
      }

      for (const log of localInspectionLogs) {
        const localVehicleId = parseInt(log.vehicleId, 10);
        const newVehicleId = vehicleIdMap.get(log.vehicleId) || vehicleIdMap.get(localVehicleId);
        if (!newVehicleId) {
          errors.push(`Failed to migrate inspection log ${log.id}: vehicle ID not found`);
          continue;
        }

        await setDoc(
          doc(db, 'inspectionLogs', migrationDocumentId(this.userId, 'inspectionLog', log.id)),
          cleanData({
            userId: this.userId,
            vehicleId: newVehicleId,
            vehicleName: log.vehicleName,
            date: Timestamp.fromDate(log.date),
            itemCount: log.itemCount,
            totalItems: log.totalItems,
          }),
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
          await setDoc(
            docRef,
            cleanData({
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
            }),
          );
          docsMigrated++;
        } catch (error) {
          console.error('Error migrating vehicle document:', docObj, error);
          errors.push(`Failed to migrate document: ${docObj.title}`);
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
  }

  /**
   * Step 3: Clear local data after successful migration
   */
  async clearLocalData(): Promise<void> {
    const belongsToThisAccount = (record: { userId?: string }) => this.isOwnedLocalRecord(record);
    await vehiclesTable.toCollection().filter(belongsToThisAccount).delete();
    await maintenanceRecordsTable.toCollection().filter(belongsToThisAccount).delete();
    await inspectionChecklistStatesTable.toCollection().filter(belongsToThisAccount).delete();
    await inspectionLogsTable.toCollection().filter(belongsToThisAccount).delete();
    await vehicleDocumentsTable.toCollection().filter(belongsToThisAccount).delete();
    await reminderTypesTable.toCollection().filter((type) => type.isCustom && belongsToThisAccount(type)).delete();
    await syncIdentityMapTable.where('userId').equals(this.userId).delete();
    console.log('Local data cleared for the active account');
  }

  /**
   * Step 4: Download cloud data to local cache
   */
  async downloadCloudDataToLocal(): Promise<void> {
    try {
      const userDocs = (collectionName: string) =>
        getDocs(query(collection(db, collectionName), where('userId', '==', this.userId)));
      const [
        vehiclesSnapshot,
        recordsSnapshot,
        typesSnapshot,
        inspectionStatesSnapshot,
        inspectionLogsSnapshot,
        docsSnapshot,
      ] = await Promise.all([
        userDocs('vehicles'),
        userDocs('maintenanceRecords'),
        userDocs('reminderTypes'),
        userDocs('inspectionChecklistStates'),
        userDocs('inspectionLogs'),
        userDocs('vehicleDocuments'),
      ]);

      // Replace the local cache atomically. If any write fails, Dexie rolls back the
      // clears and all preceding writes, preserving the previous local dataset.
      await localDb.transaction(
        'rw',
        [
          vehiclesTable,
          maintenanceRecordsTable,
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
          await this.clearLocalData();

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
        const localVehicleId = vehicleIdMap.get(data.vehicleId);
        if (!localVehicleId) {
          throw new Error(`Maintenance record ${docSnap.id} references missing vehicle ${data.vehicleId}`);
        }

        await maintenanceRecordsTable.add({
          userId: this.userId,
          vehicleId: localVehicleId,
          reminderTypeId: reminderTypeIdMap.get(data.reminderTypeId) || data.reminderTypeId,
          date: data.date?.toDate() || new Date(),
          odometer: data.odometer,
          cost: data.cost,
          currency: data.currency,
          notes: data.notes,
          receiptPhotos: data.receiptPhotos || [],
          createdAt: data.createdAt?.toDate() || new Date(),
        });
      }

      for (const docSnap of inspectionStatesSnapshot.docs) {
        const data = docSnap.data();
        const localVehicleId = vehicleIdMap.get(data.vehicleId);
        if (!localVehicleId) {
          throw new Error(`Inspection checklist state ${docSnap.id} references missing vehicle ${data.vehicleId}`);
        }

        await inspectionChecklistStatesTable.put({
          userId: this.userId,
          vehicleId: localVehicleId.toString(),
          checkedItems: data.checkedItems || {},
          updatedAt: data.updatedAt?.toDate() || new Date(),
        });
      }

      for (const docSnap of inspectionLogsSnapshot.docs) {
        const data = docSnap.data();
        const localVehicleId = vehicleIdMap.get(data.vehicleId);
        if (!localVehicleId) {
          throw new Error(`Inspection log ${docSnap.id} references missing vehicle ${data.vehicleId}`);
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
      }

      // Fix vehicleId in local reminderTypes after downloading vehicles
      const localTypes = (await reminderTypesTable.toArray()).filter((t) => t.isCustom && this.isOwnedLocalRecord(t));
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
        const localVehicleId = vehicleIdMap.get(data.vehicleId);
        if (!localVehicleId) {
          throw new Error(`Vehicle document ${docSnap.id} references missing vehicle ${data.vehicleId}`);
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
          createdAt: data.createdAt?.toDate() || new Date(),
          updatedAt: data.updatedAt?.toDate() || new Date(),
        });
      }

        },
      );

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

  // Schema v11 marks pre-existing rows as device-local. For a returning
  // account with an unambiguous completed migration marker, restore ownership
  // of its sync-supported rows before deciding whether user input is needed.
  await syncService.claimLegacyDataForReturningAccount();

  if (
    localStorage.getItem(`migration_completed_${user.uid}`) === 'true' &&
    !(await syncService.hasUnclaimedLocalData())
  ) {
    // Repair mappings written by the legacy deterministic migration before
    // the account enters normal signed-in use. Unknown cloud IDs stay unmapped.
    await syncService.backfillLegacyVehicleIdentities();
    console.log('Migration already completed, using cloud data');
    return { needsUserInput: false };
  }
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
