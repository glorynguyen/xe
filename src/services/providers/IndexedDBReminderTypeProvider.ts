import { reminderTypesTable, LocalReminderType } from '../localDb';
import { ReminderType } from '../../types';
import { IReminderTypeProvider, ReminderTypeData } from './types';
import { liveQuery } from 'dexie';

export class IndexedDBReminderTypeProvider implements IReminderTypeProvider {
    getReminderTypes(onUpdate: (data: ReminderType[]) => void, vehicleId?: string): () => void {
        const subscription = liveQuery(() => reminderTypesTable.toArray()).subscribe({
            next: (localTypes) => {
                let types = localTypes.map(this.mapToReminderType);
                if (vehicleId) {
                    types = types.filter(t => !t.vehicleId || t.vehicleId.toString() === vehicleId.toString());
                }
                onUpdate(types);
            },
            error: (error) => {
                console.error('Error observing reminder types:', error);
            }
        });

        return () => subscription.unsubscribe();
    }

    async getAll(vehicleId?: string): Promise<ReminderType[]> {
        const localTypes = await reminderTypesTable.toArray();
        const types = localTypes.map(this.mapToReminderType);
        if (vehicleId) {
            return types.filter(t => !t.vehicleId || t.vehicleId.toString() === vehicleId.toString());
        }
        return types;
    }

    async getById(id: string): Promise<ReminderType | null> {
        const localType = await reminderTypesTable.get(id);
        return localType ? this.mapToReminderType(localType) : null;
    }

    async create(typeData: ReminderTypeData): Promise<string> {
        // Generate an ID if not provided (for custom types)
        // For default types, we usually provide an ID
        const id = typeData.name.toLowerCase().replace(/\s+/g, '-');

        // Check if exists
        const existing = await reminderTypesTable.get(id);
        if (existing) {
            // If it exists but is custom, maybe we want to allow duplicates with different IDs?
            // For now, let's append a random string if it's custom
            if (typeData.isCustom) {
                const newId = `${id}-${Date.now()}`;
                await reminderTypesTable.add({
                    id: newId,
                    ...typeData
                });
                return newId;
            } else {
                // If it's a default type and exists, just return the ID
                return id;
            }
        }

        await reminderTypesTable.add({
            id,
            ...typeData
        });
        return id;
    }

    async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> {
        await reminderTypesTable.update(id, updates);
    }

    async delete(id: string): Promise<void> {
        await reminderTypesTable.delete(id);
    }

    private mapToReminderType(local: LocalReminderType): ReminderType {
        return {
            id: local.id!,
            name: local.name,
            icon: local.icon,
            isCustom: local.isCustom,
            vehicleId: local.vehicleId?.toString(),
            defaultIntervalKm: local.defaultIntervalKm,
            defaultIntervalDays: local.defaultIntervalDays
        };
    }
}
