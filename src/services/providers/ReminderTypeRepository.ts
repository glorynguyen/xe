import { ReminderType, User } from '../../types';
import { IReminderTypeProvider, ReminderTypeData } from './types';
import { DEFAULT_REMINDER_TYPES } from '../defaults';
import { IndexedDBReminderTypeProvider } from './IndexedDBReminderTypeProvider';
import { FirestoreReminderTypeProvider } from './FirestoreReminderTypeProvider';

const localProvider = new IndexedDBReminderTypeProvider();

export function getReminderTypeProvider(user: User | null, isOffline: boolean): IReminderTypeProvider {
    if (user && !isOffline) {
        return new FirestoreReminderTypeProvider(user.uid);
    }
    return localProvider;
}

export class ReminderTypeRepository {
    constructor(private provider: IReminderTypeProvider) { }

    subscribe(onUpdate: (types: ReminderType[]) => void, vehicleId?: string): () => void {
        return this.provider.getReminderTypes((customTypes) => {
            // Merge defaults with custom types
            const hasDefaults = customTypes.some(t => DEFAULT_REMINDER_TYPES.some(d => d.id === t.id));

            if (hasDefaults) {
                // Provider returns everything (IndexedDB case)
                onUpdate(customTypes);
            } else {
                // Provider returns only custom (Firestore case)
                onUpdate([...DEFAULT_REMINDER_TYPES, ...customTypes]);
            }
        }, vehicleId);
    }

    async getAll(vehicleId?: string): Promise<ReminderType[]> {
        const types = await this.provider.getAll(vehicleId);
        const hasDefaults = types.some(t => DEFAULT_REMINDER_TYPES.some(d => d.id === t.id));

        if (hasDefaults) {
            return types;
        } else {
            return [...DEFAULT_REMINDER_TYPES, ...types];
        }
    }

    async getById(id: string): Promise<ReminderType | null> {
        // Check defaults first
        const defaultType = DEFAULT_REMINDER_TYPES.find(t => t.id === id);
        if (defaultType) return defaultType;

        return this.provider.getById(id);
    }

    async createCustomType(name: string, icon: string, options?: { km?: number; days?: number; vehicleId?: string }): Promise<string> {
        return this.provider.create({
            name,
            icon,
            isCustom: true,
            vehicleId: options?.vehicleId,
            defaultIntervalKm: options?.km,
            defaultIntervalDays: options?.days
        });
    }

    async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> {
        // Prevent updating defaults
        if (DEFAULT_REMINDER_TYPES.some(t => t.id === id)) {
            throw new Error("Cannot update default reminder types.");
        }
        await this.provider.update(id, updates);
    }

    async delete(id: string): Promise<void> {
        // Prevent deleting defaults
        if (DEFAULT_REMINDER_TYPES.some(t => t.id === id)) {
            throw new Error("Cannot delete default reminder types.");
        }
        await this.provider.delete(id);
    }
}
