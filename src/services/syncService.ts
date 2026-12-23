// src/services/syncService.ts
// Complete sync architecture for merging IndexedDB with Firebase

import { AuthUser } from '../types';
import {
  vehiclesTable,
  maintenanceRecordsTable,
  reminderTypesTable,
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  vehicleDocumentsTable,
} from './localDb';
import {
  collection,
  getDocs,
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
import localDb from './localDb';

function migrationDocumentId(userId: string, entity: string, localId: string | number): string {
  // A deterministic document ID makes retrying a partially completed migration idempotent.
  return `legacy_${userId}_${entity}_${encodeURIComponent(String(localId))}`;
}

interface SyncStatus {
  lastSyncTimestamp: number;
  migrationCompleted: boolean;
  hasLocalData: boolean;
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
    return !record.userId || record.userId === 'local' || record.userId === this.userId;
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
            cleanData({
              userId: this.userId,
              nickname: vehicle.nickname,
              model: vehicle.model,
              year: vehicle.year,
              oilChangeIntervalKm: vehicle.oilChangeIntervalKm || 5000,
              oilChangeIntervalDays: vehicle.oilChangeIntervalDays || 180,
              reminderIntervals: newReminderIntervals,
              createdAt: vehicle.createdAt,
              updatedAt: new Date(),
            }),
          );

          // Map old local ID to new Firebase ID
          if (vehicle.id) {
            vehicleIdMap.set(vehicle.id, newVehicleId);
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

      // Migrate maintenance records with updated vehicle IDs and type IDs
      const batch = writeBatch(db);
      for (const record of localRecords) {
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

          // Get the new Firebase ID for this vehicle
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
        } catch (error) {
          console.error('Error migrating maintenance record:', record, error);
          errors.push(`Failed to migrate maintenance record`);
        }
      }

      // Commit all records at once
      if (recordsMigrated > 0) {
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
          doc(db, 'inspectionLogs', log.id),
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
        ],
        async () => {
          await this.clearLocalData();

      const vehicleIdMap = new Map<string, number>();

      // Download custom types
      for (const docSnap of typesSnapshot.docs) {
        const data = docSnap.data();
        await reminderTypesTable.add({
          id: docSnap.id,
          userId: this.userId,
          name: data.name,
          icon: data.icon,
          isCustom: true,
          vehicleId: data.vehicleId, // String ID from Firebase
          defaultIntervalKm: data.defaultIntervalKm,
          defaultIntervalDays: data.defaultIntervalDays,
        });
      }

      // Download vehicles
      for (const docSnap of vehiclesSnapshot.docs) {
        const data = docSnap.data();
        const localId = await vehiclesTable.add({
          userId: this.userId,
          nickname: data.nickname,
          model: data.model,
          year: data.year,
          oilChangeIntervalKm: data.oilChangeIntervalKm,
          oilChangeIntervalDays: data.oilChangeIntervalDays,
          reminderIntervals: data.reminderIntervals || {},
          createdAt: data.createdAt?.toDate() || new Date(),
          updatedAt: data.updatedAt?.toDate() || new Date(),
        });
        const numericLocalId = Number(localId);
        if (!Number.isSafeInteger(numericLocalId) || numericLocalId <= 0) {
          throw new Error(`Invalid local vehicle ID created for cloud vehicle ${docSnap.id}`);
        }
        vehicleIdMap.set(docSnap.id, numericLocalId);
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
          reminderTypeId: data.reminderTypeId,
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
      const localTypes = (await reminderTypesTable.toArray()).filter((t) => t.isCustom);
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
        const result = await this.performInitialMigration();
        if (!result.success) {
          throw new Error(`Local migration incomplete: ${result.errors.join('; ')}`);
        }
        return;
      }

      case 'keep-cloud':
        await this.downloadCloudDataToLocal();
        localStorage.setItem(`migration_completed_${this.userId}`, 'true');
        return;

      case 'merge':
        // The current smart merge only merges vehicles, not related records.
        // Do not mark the whole account migration as complete until that is implemented.
        await this.performSmartMerge();
        return;
    }
  }

  /**
   * Step 6: Smart merge
   */
  private async performSmartMerge(): Promise<void> {
    // Legacy merge logic remains largely the same but updated for maintenanceRecords
    const localVehicles = (await vehiclesTable.toArray()).filter((vehicle) => this.isOwnedLocalRecord(vehicle));
    const cloudVehicles = await getDocs(
      query(collection(db, 'vehicles'), where('userId', '==', this.userId)),
    );

    const cloudVehicleMap = new Map();
    cloudVehicles.docs.forEach((doc) => {
      const data = doc.data();
      cloudVehicleMap.set(data.nickname.toLowerCase().trim(), {
        id: doc.id,
        ...data,
      });
    });

    for (const localVehicle of localVehicles) {
      const key = localVehicle.nickname.toLowerCase().trim();

      if (cloudVehicleMap.has(key)) {
        const cloudVehicle = cloudVehicleMap.get(key);
        const localUpdated = localVehicle.updatedAt.getTime();
        const cloudUpdated = cloudVehicle.updatedAt?.toDate().getTime() || 0;

        if (localUpdated > cloudUpdated) {
          await setDoc(
            doc(db, 'vehicles', cloudVehicle.id),
            cleanData({
              ...cloudVehicle,
              ...localVehicle,
              userId: this.userId,
              updatedAt: new Date(),
            }),
          );
        }
      } else {
        const vehicleRef = doc(collection(db, 'vehicles'));
        await setDoc(
          vehicleRef,
          cleanData({
            userId: this.userId,
            nickname: localVehicle.nickname,
            model: localVehicle.model,
            year: localVehicle.year,
            oilChangeIntervalKm: localVehicle.oilChangeIntervalKm,
            oilChangeIntervalDays: localVehicle.oilChangeIntervalDays,
            reminderIntervals: localVehicle.reminderIntervals || {},
            createdAt: localVehicle.createdAt,
            updatedAt: new Date(),
          }),
        );
      }
    }

    console.log('Smart merge completed');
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
  // Case 1: Migration already done - skip all local/cloud scans so startup stays fast
  if (localStorage.getItem(`migration_completed_${user.uid}`) === 'true') {
    console.log('Migration already completed, using cloud data');
    return { needsUserInput: false };
  }

  const syncService = new SyncService(user.uid);
  const status = await syncService.checkSyncStatus();

  console.log('Sync status:', status);

  // Case 2: No local data - download from cloud (if any)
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
