import { onAuthStateChanged } from 'firebase/auth';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { auth, db } from '../../src/services/firebase';
import {
  maintenanceRecordsTable,
  reminderTypesTable,
  vehiclesTable,
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  vehicleDocumentsTable,
  syncIdentityMapTable,
  syncOutboxTable,
} from '../../src/services/localDb';
import localDb from '../../src/services/localDb';
import { SyncService } from '../../src/services/syncService';
import {
  IndexedDBMaintenanceRecordProvider,
} from '../../src/services/providers/IndexedDBMaintenanceRecordProvider';

/**
 * Exercises the production migration with real Dexie auto-increment IDs and
 * the Firebase Auth/Firestore emulators. The browser test calls this module.
 */
export async function migrateNumericReminderTypeReferences(
  userId: string,
  seedLegacyPartialMigration = false,
) {
  // Wait until Firebase Auth has restored the emulator session injected by
  // the Playwright helper before issuing authenticated Firestore operations.
  const authenticatedUser = await new Promise<import('firebase/auth').User | null>((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
  });
  if (!authenticatedUser || authenticatedUser.uid !== userId) {
    throw new Error('Migration harness requires the expected authenticated emulator user');
  }

    await localDb.open();
    const now = new Date('2026-12-26T00:00:00.000Z');
    const vehicleId = Number(await vehiclesTable.add({
      userId,
      nickname: 'Migration numeric-ID vehicle',
      createdAt: now,
      updatedAt: now,
      reminderIntervals: {},
    }));

    const reminderTypeId = Number(await reminderTypesTable.add({
      userId,
      name: 'Custom numeric-ID reminder',
      isCustom: true,
      vehicleId,
      defaultIntervalKm: 5000,
    }));

    // IndexedDB object keys and record references are strings even though
    // Dexie generated the reminder type's primary key as a number.
    await vehiclesTable.update(vehicleId, {
      reminderIntervals: {
        [String(reminderTypeId)]: { km: 4500, days: 180 },
      },
    });
    const localMaintenanceRecordId = Number(await maintenanceRecordsTable.add({
      userId,
      vehicleId,
      reminderTypeId: String(reminderTypeId),
      date: now,
      odometer: 12000,
      serviceProviderName: 'Migration Garage',
      serviceProviderPhone: '+1-555-0100',
      serviceProviderAddress: '10 Test Street',
      warrantyUntilDate: new Date('2027-12-26T00:00:00.000Z'),
      warrantyUntilOdometer: 22000,
      createdAt: now,
    }));
    await inspectionChecklistStatesTable.put({
      userId,
      vehicleId: String(vehicleId),
      checkedItems: { 'oil-level': true },
      updatedAt: now,
    });
    await inspectionLogsTable.add({
      id: 'migration-inspection-log',
      userId,
      vehicleId: String(vehicleId),
      vehicleName: 'Migration numeric-ID vehicle',
      date: now,
      itemCount: 1,
      totalItems: 14,
    });
    await vehicleDocumentsTable.add({
      id: 'migration-vehicle-document',
      userId,
      vehicleId: String(vehicleId),
      type: 'insurance',
      title: 'Migration insurance policy',
      provider: 'Example insurer',
      expiryDate: new Date('2027-12-31T00:00:00.000Z'),
      createdAt: now,
      updatedAt: now,
    });

    let legacyReminderTypeDocumentId: string | undefined;
    if (seedLegacyPartialMigration) {
      // Reproduce the old two-pass migration's interrupted state using the
      // Emulator's owner credential, which bypasses Rules for fixture setup.
      const remoteVehicleId = `legacy_${userId}_vehicle_${encodeURIComponent(String(vehicleId))}`;
      legacyReminderTypeDocumentId =
        `legacy_${userId}_reminderType_${encodeURIComponent(String(reminderTypeId))}`;
      const seedDocument = async (collectionName: string, documentId: string, fields: Record<string, unknown>) => {
        const encodedFields: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(fields)) {
          if (typeof value === 'string') encodedFields[key] = { stringValue: value };
          else if (typeof value === 'number') encodedFields[key] = { integerValue: String(value) };
          else if (typeof value === 'boolean') encodedFields[key] = { booleanValue: value };
        }
        const response = await fetch(
          `http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/${collectionName}/${documentId}`,
          {
            method: 'PATCH',
            headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: encodedFields }),
          },
        );
        if (!response.ok) {
          throw new Error(`Failed to seed legacy ${collectionName} fixture: ${await response.text()}`);
        }
      };

      await seedDocument('vehicles', remoteVehicleId, {
        userId,
        revision: 1,
        lifecycle: 'active',
      });
      await seedDocument('reminderTypes', legacyReminderTypeDocumentId, {
        userId,
        name: 'Interrupted legacy reminder',
        isCustom: true,
        vehicleId,
      });
    }

    const migration = await new SyncService(userId).performInitialMigration();
    const [vehicles, reminderTypes, maintenanceRecords, inspectionStates, inspectionLogs, vehicleDocuments] = await Promise.all([
      getDocs(query(collection(db, 'vehicles'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'reminderTypes'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'maintenanceRecords'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'inspectionChecklistStates'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'inspectionLogs'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'vehicleDocuments'), where('userId', '==', userId))),
    ]);
    const migrationMaintenanceIdentities = (await syncIdentityMapTable.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'maintenanceRecord');
    const migrationInspectionIdentities = (await syncIdentityMapTable.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'inspectionChecklistState' || entry.entityType === 'inspectionLog');
    const migrationVehicleDocumentIdentities = (await syncIdentityMapTable.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'vehicleDocument');

    // Exercise cloud materialization too: it must rebuild the same durable local-to-remote
    // identity mappings after atomically replacing the account cache.
    let materializedMaintenanceIdentities: typeof migrationMaintenanceIdentities = [];
    let materializedMaintenanceRecords: Array<Record<string, unknown>> = [];
    let materializedMaintenanceUpdateOperation: Record<string, unknown> | undefined;
    let materializedMaintenanceDeleteOperation: Record<string, unknown> | undefined;
    let materializedInspectionIdentities: typeof migrationInspectionIdentities = [];
    let materializedVehicleDocumentIdentities: typeof migrationVehicleDocumentIdentities = [];
    if (!seedLegacyPartialMigration) {
      await new SyncService(userId).downloadCloudDataToLocal();
      materializedMaintenanceIdentities = (await syncIdentityMapTable.where('userId').equals(userId).toArray())
        .filter((entry) => entry.entityType === 'maintenanceRecord');
      const downloadedRecords = await maintenanceRecordsTable.where('userId').equals(userId).toArray();
      materializedMaintenanceRecords = downloadedRecords.map((record) => ({
          id: String(record.id),
          serviceProviderName: record.serviceProviderName,
          serviceProviderPhone: record.serviceProviderPhone,
          serviceProviderAddress: record.serviceProviderAddress,
          warrantyUntilDate: record.warrantyUntilDate?.toISOString(),
          warrantyUntilOdometer: record.warrantyUntilOdometer,
        }));

      const materializedRecord = downloadedRecords[0];
      if (!materializedRecord?.id) {
        throw new Error('Cloud materialization did not create a local Maintenance record');
      }
      const maintenanceProvider = new IndexedDBMaintenanceRecordProvider(userId);
      await maintenanceProvider.updateMaintenanceRecord(String(materializedRecord.id), {
        notes: 'Updated after cloud materialization',
      });
      const maintenanceOperations = await syncOutboxTable
        .where('[userId+entityType+localId+sequence]')
        .between(
          [userId, 'maintenanceRecord', String(materializedRecord.id), 0],
          [userId, 'maintenanceRecord', String(materializedRecord.id), Number.MAX_SAFE_INTEGER],
        )
        .toArray();
      materializedMaintenanceUpdateOperation =
        maintenanceOperations[maintenanceOperations.length - 1];
      await maintenanceProvider.deleteMaintenanceRecord(String(materializedRecord.id));
      const operationsAfterDelete = await syncOutboxTable
        .where('[userId+entityType+localId+sequence]')
        .between(
          [userId, 'maintenanceRecord', String(materializedRecord.id), 0],
          [userId, 'maintenanceRecord', String(materializedRecord.id), Number.MAX_SAFE_INTEGER],
        )
        .toArray();
      materializedMaintenanceDeleteOperation =
        operationsAfterDelete[operationsAfterDelete.length - 1];
      materializedInspectionIdentities = (await syncIdentityMapTable.where('userId').equals(userId).toArray())
        .filter((entry) => entry.entityType === 'inspectionChecklistState' || entry.entityType === 'inspectionLog');
      materializedVehicleDocumentIdentities = (await syncIdentityMapTable.where('userId').equals(userId).toArray())
        .filter((entry) => entry.entityType === 'vehicleDocument');
    }

    return {
      migration,
      localVehicleId: String(vehicleId),
      localMaintenanceRecordId: String(localMaintenanceRecordId),
      localInspectionLogId: 'migration-inspection-log',
      localReminderTypeId: String(reminderTypeId),
      legacyReminderTypeDocumentId,
      vehicles: vehicles.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      reminderTypes: reminderTypes.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      maintenanceRecords: maintenanceRecords.docs.map((snapshot) => ({
        ...snapshot.data(),
        warrantyUntilDate: snapshot.data().warrantyUntilDate?.toDate?.().toISOString(),
      })),
      materializedMaintenanceRecords,
      materializedMaintenanceUpdateOperation,
      materializedMaintenanceDeleteOperation,
      inspectionStates: inspectionStates.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      inspectionLogs: inspectionLogs.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      vehicleDocuments: vehicleDocuments.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      migrationMaintenanceIdentities,
      materializedMaintenanceIdentities,
      migrationInspectionIdentities,
      materializedInspectionIdentities,
      migrationVehicleDocumentIdentities,
      materializedVehicleDocumentIdentities,
    };
}
