import { IVehicleProvider, VehicleData, VehicleUpdateData } from './types';
import {
  vehiclesTable, oilChangesTable, maintenanceRecordsTable, reminderTypesTable,
  inspectionChecklistStatesTable, inspectionLogsTable, vehicleDocumentsTable,
  fuelRecordsTable, partsTable,
  LocalVehicle,
} from '../localDb';
import { Vehicle } from '../../types';
import { liveQuery } from 'dexie';
import localDb from '../localDb';

export class IndexedDBVehicleProvider implements IVehicleProvider {
  constructor(private readonly userId = 'local') {}

  public getVehicles(onVehiclesUpdate: (vehicles: Vehicle[]) => void): () => void {
    const subscription = liveQuery(async () =>
      (await vehiclesTable.orderBy('createdAt').reverse().toArray())
        .filter((vehicle) => (vehicle.userId ?? 'local') === this.userId),
    ).subscribe({
      next: (localVehicles) => onVehiclesUpdate(localVehicles.map((v) => ({
        ...v,
        userId: v.userId ?? 'local',
        id: v.id!.toString(),
      }) as Vehicle)),
      error: (error) => console.error('Error observing vehicles:', error),
    });
    return () => subscription.unsubscribe();
  }

  public async addVehicle(vehicleData: VehicleData): Promise<string> {
    const now = new Date();
    const newVehicle: LocalVehicle = {
      ...vehicleData,
      userId: this.userId,
      createdAt: now,
      updatedAt: now,
    };
    const id = await vehiclesTable.add(newVehicle);
    return String(id);
  }

  public async updateVehicle(vehicleId: string, updates: VehicleUpdateData): Promise<void> {
    const id = Number(vehicleId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid vehicle ID: ${vehicleId}`);
    const existing = await vehiclesTable.get(id);
    if (!existing || (existing.userId ?? 'local') !== this.userId) return;
    await vehiclesTable.update(id, { ...updates, updatedAt: new Date() });
  }

  public async deleteVehicle(vehicleId: string): Promise<void> {
    const id = Number(vehicleId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid vehicle ID: ${vehicleId}`);

    await localDb.transaction('rw', [
      vehiclesTable, oilChangesTable, maintenanceRecordsTable, reminderTypesTable,
      inspectionChecklistStatesTable, inspectionLogsTable, vehicleDocumentsTable,
      fuelRecordsTable, partsTable,
    ], async () => {
      const vehicle = await vehiclesTable.get(id);
      if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) return;

      await oilChangesTable.where('vehicleId').equals(id).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await maintenanceRecordsTable.where('vehicleId').equals(id).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await inspectionChecklistStatesTable.where('vehicleId').equals(String(id)).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await inspectionLogsTable.where('vehicleId').equals(String(id)).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await vehicleDocumentsTable.where('vehicleId').equals(String(id)).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await fuelRecordsTable.where('vehicleId').equals(String(id)).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await partsTable.where('vehicleId').equals(String(id)).and((r) => (r.userId ?? 'local') === this.userId).delete();
      await reminderTypesTable.toCollection().filter((type) =>
        type.isCustom && String(type.vehicleId) === String(id) && (type.userId ?? 'local') === this.userId,
      ).delete();
      await vehiclesTable.delete(id);
    });
  }
}
