import { createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { auth, db } from '../../src/services/firebase';
import {
  maintenanceRecordsTable,
  reminderTypesTable,
  vehiclesTable,
} from '../../src/services/localDb';
import localDb from '../../src/services/localDb';
import { SyncService } from '../../src/services/syncService';

/**
 * Exercises the production migration with real Dexie auto-increment IDs and
 * the Firebase Auth/Firestore emulators. The browser test calls this module.
 */
export async function migrateNumericReminderTypeReferences() {
  const email = `migration-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const credential = await createUserWithEmailAndPassword(auth, email, 'password123');
  const userId = credential.user.uid;

  try {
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
    await maintenanceRecordsTable.add({
      userId,
      vehicleId,
      reminderTypeId: String(reminderTypeId),
      date: now,
      odometer: 12000,
      createdAt: now,
    });

    const migration = await new SyncService(userId).performInitialMigration();
    const [vehicles, reminderTypes, maintenanceRecords] = await Promise.all([
      getDocs(query(collection(db, 'vehicles'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'reminderTypes'), where('userId', '==', userId))),
      getDocs(query(collection(db, 'maintenanceRecords'), where('userId', '==', userId))),
    ]);

    return {
      migration,
      localReminderTypeId: String(reminderTypeId),
      vehicles: vehicles.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      reminderTypes: reminderTypes.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
      maintenanceRecords: maintenanceRecords.docs.map((snapshot) => snapshot.data()),
    };
  } finally {
    await signOut(auth);
  }
}
