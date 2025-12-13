import { oilChangesTable, maintenanceRecordsTable, reminderTypesTable } from '../services/localDb';
import { DEFAULT_REMINDER_TYPES } from '../services/defaults';
import { collection, getDocs, query, where, addDoc, Timestamp } from 'firebase/firestore';
import { db } from '../services/firebase';

export async function migrateOilChangesToMaintenanceRecords() {
    try {
        // 1. Seed default reminder types if they don't exist
        for (const type of DEFAULT_REMINDER_TYPES) {
            const existing = await reminderTypesTable.get(type.id);
            if (!existing) {
                await reminderTypesTable.add(type);
                console.log(`Seeded reminder type: ${type.name} `);
            }
        }

        // 2. Check if we need to migrate oil changes
        const oilChanges = await oilChangesTable.toArray();
        const maintenanceRecords = await maintenanceRecordsTable.where('reminderTypeId').equals('oil-change').toArray();

        // Only migrate if we have oil changes but no corresponding maintenance records
        // This prevents double migration if the user runs this multiple times
        if (oilChanges.length > 0 && maintenanceRecords.length === 0) {
            console.log(`Found ${oilChanges.length} oil changes to migrate...`);

            const newRecords = oilChanges.map(change => ({
                vehicleId: change.vehicleId,
                reminderTypeId: 'oil-change',
                date: change.date,
                odometer: change.odometer,
                notes: change.notes,
                createdAt: change.createdAt
            }));

            await maintenanceRecordsTable.bulkAdd(newRecords);
            console.log(`Successfully migrated ${newRecords.length} records to maintenanceRecords`);
        } else {
            console.log('No migration needed or already migrated.');
        }
    } catch (error) {
        console.error('Migration failed:', error);
    }
}

/**
 * Migrate Firestore oilChanges collection to maintenanceRecords collection
 * This should be called once per user after sign-in
 */
export async function migrateFirestoreOilChangesToMaintenanceRecords(userId: string): Promise<{
    success: boolean;
    migrated: number;
    skipped: number;
    error?: string;
}> {
    try {
        console.log(`[Firebase Migration] Starting migration for user: ${userId}`);

        // 1. Get all oilChanges for this user
        const oilChangesQuery = query(
            collection(db, 'oilChanges'),
            where('userId', '==', userId)
        );
        const oilChangesSnapshot = await getDocs(oilChangesQuery);

        if (oilChangesSnapshot.empty) {
            console.log('[Firebase Migration] No oilChanges found to migrate');
            return { success: true, migrated: 0, skipped: 0 };
        }

        // 2. Get existing maintenanceRecords for this user
        // Note: Query only by userId to avoid composite index requirement
        // We filter by reminderTypeId client-side
        const existingRecordsQuery = query(
            collection(db, 'maintenanceRecords'),
            where('userId', '==', userId)
        );
        const existingRecordsSnapshot = await getDocs(existingRecordsQuery);

        // Create a Set of existing record signatures to detect duplicates
        // We use vehicleId + date + odometer as a unique signature
        // Filter client-side for oil-change records only
        const existingSignatures = new Set<string>();
        existingRecordsSnapshot.docs.forEach(doc => {
            const data = doc.data();
            // Only consider oil-change records for duplicate detection
            if (data.reminderTypeId !== 'oil-change') return;
            const date = data.date?.toDate?.() || data.date;
            const signature = `${data.vehicleId}-${date?.getTime?.() || date}-${data.odometer}`;
            existingSignatures.add(signature);
        });

        console.log(`[Firebase Migration] Found ${oilChangesSnapshot.size} oilChanges, ${existingSignatures.size} existing maintenanceRecords`);

        let migrated = 0;
        let skipped = 0;

        // 3. Migrate each oilChange to maintenanceRecords
        for (const oilChangeDoc of oilChangesSnapshot.docs) {
            const oilChange = oilChangeDoc.data();
            const date = oilChange.date?.toDate?.() || oilChange.date;
            const signature = `${oilChange.vehicleId}-${date?.getTime?.() || date}-${oilChange.odometer}`;

            // Skip if already migrated
            if (existingSignatures.has(signature)) {
                skipped++;
                continue;
            }

            // Create new maintenanceRecord
            await addDoc(collection(db, 'maintenanceRecords'), {
                userId: userId,
                vehicleId: oilChange.vehicleId,
                reminderTypeId: 'oil-change',
                date: oilChange.date,
                odometer: oilChange.odometer,
                notes: oilChange.notes || null,
                createdAt: oilChange.createdAt || Timestamp.now()
            });

            migrated++;
        }

        console.log(`[Firebase Migration] Complete: ${migrated} migrated, ${skipped} skipped (already existed)`);

        return { success: true, migrated, skipped };

    } catch (error) {
        console.error('[Firebase Migration] Error:', error);
        return {
            success: false,
            migrated: 0,
            skipped: 0,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

