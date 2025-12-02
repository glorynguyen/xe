import { oilChangesTable, maintenanceRecordsTable, reminderTypesTable } from '../services/localDb';
import { DEFAULT_REMINDER_TYPES } from '../services/defaults';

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
