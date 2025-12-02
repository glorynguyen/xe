import { MaintenanceRecord, User } from '../../types';
import { IMaintenanceRecordProvider, MaintenanceRecordData, MaintenanceRecordUpdateData } from './types';
import { IndexedDBMaintenanceRecordProvider } from './IndexedDBMaintenanceRecordProvider';
import { FirestoreMaintenanceRecordProvider } from './FirestoreMaintenanceRecordProvider';

const localProvider = new IndexedDBMaintenanceRecordProvider();

export function getMaintenanceRecordProvider(user: User | null, isOffline: boolean): IMaintenanceRecordProvider {
    if (user && !isOffline) {
        return new FirestoreMaintenanceRecordProvider(user.uid);
    }
    return localProvider;
}

export class MaintenanceRecordRepository {
    // ... (rest of the class)
    constructor(private provider: IMaintenanceRecordProvider) { }

    subscribe(
        onUpdate: (records: MaintenanceRecord[]) => void,
        vehicleId?: string,
        reminderTypeId?: string
    ): () => void {
        return this.provider.getMaintenanceRecords(onUpdate, vehicleId, reminderTypeId);
    }

    async add(data: MaintenanceRecordData): Promise<void> {
        await this.provider.addMaintenanceRecord(data);
    }

    async update(id: string, updates: MaintenanceRecordUpdateData): Promise<void> {
        await this.provider.updateMaintenanceRecord(id, updates);
    }

    async delete(id: string): Promise<void> {
        await this.provider.deleteMaintenanceRecord(id);
    }

    async getLastRecord(vehicleId: string, reminderTypeId: string): Promise<MaintenanceRecord | null> {
        return this.provider.getLastMaintenanceRecord(vehicleId, reminderTypeId);
    }
}
