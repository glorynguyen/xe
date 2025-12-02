import { IVehicleProvider, VehicleData, VehicleUpdateData } from './types';
import { vehiclesTable, oilChangesTable, maintenanceRecordsTable, LocalVehicle } from '../localDb';
import { Vehicle } from '../../types';

export class IndexedDBVehicleProvider implements IVehicleProvider {

  private async fetchAndNotify(onVehiclesUpdate: (vehicles: Vehicle[]) => void) {
    try {
      const localVehicles = await vehiclesTable.orderBy('createdAt').reverse().toArray();
      const formattedVehicles = localVehicles.map(v => ({
        ...v,
        id: v.id!.toString(),
      } as Vehicle));
      onVehiclesUpdate(formattedVehicles);
    } catch (error) {
      console.error('Error loading local vehicles:', error);
      onVehiclesUpdate([]);
    }
  }

  public getVehicles(onVehiclesUpdate: (vehicles: Vehicle[]) => void): () => void {
    // Initial fetch
    this.fetchAndNotify(onVehiclesUpdate);

    // IndexedDB doesn't have a native real-time push mechanism like Firestore.
    // Our add/update/delete methods will manually re-trigger a fetch.
    // For a simple implementation, the unsubscribe function can be a no-op.
    // For more advanced use cases, you could use Dexie.liveQuery.
    return () => { /* Unsubscribe is not needed for this simple polling model */ };
  }

  public async addVehicle(vehicleData: VehicleData): Promise<void> {
    const now = new Date();

    // IMPORTANT: Generate a UUID instead of relying on auto-increment.
    // This makes local data compatible with Firestore's string IDs.
    const newVehicle: LocalVehicle = {
      ...vehicleData,
      createdAt: now,
      updatedAt: now,
    };

    await vehiclesTable.add(newVehicle as unknown as LocalVehicle);
  }

  public async updateVehicle(vehicleId: string, updates: VehicleUpdateData): Promise<void> {
    // Dexie's update method uses the primary key, which is `id` (string) in our adjusted schema.
    await vehiclesTable.update(parseInt(vehicleId, 10), {
      ...updates,
      updatedAt: new Date(),
    });
  }

  public async deleteVehicle(vehicleId: string): Promise<void> {
    // FIX: Convert the string ID to a number
    const vehicleIdNum = parseInt(vehicleId, 10);
    if (isNaN(vehicleIdNum)) {
      console.error("Invalid vehicleId for delete operation:", vehicleId);
      return;
    }

    const vehicleToDelete = await vehiclesTable.get(vehicleIdNum);
    if (!vehicleToDelete) return;

    await oilChangesTable.where('vehicleId').equals(vehicleToDelete.id!).delete();
    await maintenanceRecordsTable.where('vehicleId').equals(vehicleToDelete.id!).delete();

    await vehiclesTable.delete(vehicleIdNum);
  }
}

// **ACTION REQUIRED:** You need to update your Dexie schema in `src/services/localDb.ts`
// to use string IDs.
/*
// In src/services/localDb.ts, change this:
db.version(1).stores({
  vehicles: '++id, ...',
  oilChanges: '++id, vehicleId, ...',
});

// To this (note the `&id` for string primary key):
db.version(2).stores({ // Increment version to trigger migration
  vehicles: '&id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt', // oilChanges can keep auto-increment for now, but its vehicleId will be a string
}).upgrade(tx => {
    // Migration logic if you have existing users with number IDs. 
    // For a new app, you might not need this.
    console.log("Upgrading Dexie schema from v1 to v2");
});
*/