import { maintenanceRecordsTable, LocalMaintenanceRecord } from '../localDb';
import { MaintenanceRecord } from '../../types';
import { IMaintenanceRecordProvider, MaintenanceRecordData, MaintenanceRecordUpdateData } from './types';
import { liveQuery } from 'dexie';

export class IndexedDBMaintenanceRecordProvider implements IMaintenanceRecordProvider {
    getMaintenanceRecords(
        onUpdate: (data: MaintenanceRecord[]) => void,
        vehicleId?: string,
        reminderTypeId?: string
    ): () => void {
        const subscription = liveQuery(async () => {
            let collection = maintenanceRecordsTable.toCollection();

            if (vehicleId) {
                collection = maintenanceRecordsTable.where('vehicleId').equals(parseInt(vehicleId));
            }

            let records = await collection.reverse().sortBy('date');

            if (reminderTypeId) {
                records = records.filter(r => r.reminderTypeId === reminderTypeId);
            }

            return records;
        }).subscribe({
            next: (localRecords) => {
                const records = localRecords.map(this.mapToMaintenanceRecord);
                onUpdate(records);
            },
            error: (error) => {
                console.error('Error observing maintenance records:', error);
            }
        });

        return () => subscription.unsubscribe();
    }

    async addMaintenanceRecord(data: MaintenanceRecordData): Promise<void> {
        const vehicleId = parseInt(data.vehicleId);
        if (isNaN(vehicleId)) {
            throw new Error(`Invalid vehicle ID: ${data.vehicleId}`);
        }

        await maintenanceRecordsTable.add({
            vehicleId: vehicleId,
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
            createdAt: new Date()
        });
    }

    async updateMaintenanceRecord(recordId: string, updates: MaintenanceRecordUpdateData): Promise<void> {
        // Dexie uses number for auto-incremented IDs, but our interface uses string
        const id = parseInt(recordId);
        if (isNaN(id)) {
            throw new Error(`Invalid record ID: ${recordId}`);
        }

        const { vehicleId: _, ...rest } = updates;
        const localUpdates: Record<string, unknown> = { ...rest };
        
        if (updates.vehicleId) {
            const vid = parseInt(updates.vehicleId);
            if (isNaN(vid)) {
                throw new Error(`Invalid vehicle ID: ${updates.vehicleId}`);
            }
            localUpdates.vehicleId = vid;
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await maintenanceRecordsTable.update(id, localUpdates as any);
    }

    async deleteMaintenanceRecord(recordId: string): Promise<void> {
        const id = parseInt(recordId);
        if (isNaN(id)) {
            throw new Error(`Invalid record ID: ${recordId}`);
        }
        await maintenanceRecordsTable.delete(id);
    }

    async getLastMaintenanceRecord(vehicleId: string, reminderTypeId: string): Promise<MaintenanceRecord | null> {
        const record = await maintenanceRecordsTable
            .where('vehicleId')
            .equals(parseInt(vehicleId))
            .and(r => r.reminderTypeId === reminderTypeId)
            .reverse()
            .sortBy('date')
            .then(records => records[0]);

        return record ? this.mapToMaintenanceRecord(record) : null;
    }

    private mapToMaintenanceRecord(local: LocalMaintenanceRecord): MaintenanceRecord {
        return {
            id: local.id?.toString() || '',
            vehicleId: local.vehicleId.toString(),
            userId: 'local', // Local records don't have userId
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
            createdAt: local.createdAt
        };
    }
}
