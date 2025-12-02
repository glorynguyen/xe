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

    subscribe(onUpdate: (types: ReminderType[]) => void): () => void {
        return this.provider.getReminderTypes((customTypes) => {
            // Merge defaults with custom types
            // If provider is IndexedDB, it might return everything (including seeded defaults)
            // If provider is Firestore, it returns only custom types

            // We need to know if we should merge or if the provider already has everything.
            // IndexedDB provider returns everything from the table.
            // Firestore provider returns only custom types.

            // A simple heuristic: check if defaults are present in the result.
            // Or better: The repository should know which provider it's using? No, that breaks abstraction.

            // Let's assume the provider returns what it has.
            // If it's Firestore, we merge. If it's IndexedDB, we (maybe) merge if they are missing?
            // But IndexedDB is seeded.

            // However, if we are using Firestore, we want to show defaults + custom.
            // If we are using IndexedDB, we want to show what's in DB (which includes defaults).

            // To handle this cleanly:
            // We can check if the result contains the default IDs.

            const hasDefaults = customTypes.some(t => DEFAULT_REMINDER_TYPES.some(d => d.id === t.id));

            if (hasDefaults) {
                // Provider returns everything (IndexedDB case)
                onUpdate(customTypes);
            } else {
                // Provider returns only custom (Firestore case)
                onUpdate([...DEFAULT_REMINDER_TYPES, ...customTypes]);
            }
        });
    }

    async getAll(): Promise<ReminderType[]> {
        const types = await this.provider.getAll();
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

    async createCustomType(name: string, icon: string, defaultIntervals?: { km?: number; days?: number }): Promise<string> {
        return this.provider.create({
            name,
            icon,
            isCustom: true,
            defaultIntervalKm: defaultIntervals?.km,
            defaultIntervalDays: defaultIntervals?.days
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
