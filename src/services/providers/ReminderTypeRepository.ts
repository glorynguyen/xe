import { ReminderType, AuthUser } from '../../types';
import {
  IReminderTypeProvider,
  IReminderTypeSnapshotProvider,
  ReminderTypeData,
} from './types';
import { DEFAULT_REMINDER_TYPES } from '../defaults';
import { IndexedDBReminderTypeProvider } from './IndexedDBReminderTypeProvider';
import { FirestoreReminderTypeSnapshotProvider } from './FirestoreReminderTypeProvider';

/**
 * Every authenticated mutation is local-first. Connectivity only affects when
 * the account worker can replay the durable outbox, never which CRUD provider
 * the UI calls.
 */
export function getReminderTypeProvider(user: AuthUser | null): IReminderTypeProvider {
  return new IndexedDBReminderTypeProvider(user?.uid ?? 'local');
}

/** Firestore contributes inbound server snapshots, never UI CRUD mutations. */
export function getReminderTypeSnapshotProvider(
  user: AuthUser | null,
): IReminderTypeSnapshotProvider | null {
  return user ? new FirestoreReminderTypeSnapshotProvider(user.uid) : null;
}

export class ReminderTypeRepository {
  constructor(
    private provider: IReminderTypeProvider,
    private snapshotProvider: IReminderTypeSnapshotProvider | null = null,
  ) {}

  subscribe(onUpdate: (types: ReminderType[]) => void, vehicleId?: string): () => void {
    // Start cloud ingestion separately from the local live query. Snapshot
    // writes materialize into Dexie and are observed by the local subscription.
    const unsubscribeSnapshots = this.snapshotProvider?.subscribeRemoteSnapshots() ?? (() => {});
    const unsubscribeLocal = this.provider.getReminderTypes((customTypes) => {
      const hasDefaults = customTypes.some((t) =>
        DEFAULT_REMINDER_TYPES.some((d) => d.id === t.id),
      );

      if (hasDefaults) {
        onUpdate(customTypes);
      } else {
        onUpdate([...DEFAULT_REMINDER_TYPES, ...customTypes]);
      }
    }, vehicleId);

    return () => {
      unsubscribeSnapshots();
      unsubscribeLocal();
    };
  }

  async getAll(vehicleId?: string): Promise<ReminderType[]> {
    const types = await this.provider.getAll(vehicleId);
    const hasDefaults = types.some((t) => DEFAULT_REMINDER_TYPES.some((d) => d.id === t.id));

    if (hasDefaults) return types;
    return [...DEFAULT_REMINDER_TYPES, ...types];
  }

  async getById(id: string): Promise<ReminderType | null> {
    const defaultType = DEFAULT_REMINDER_TYPES.find((t) => t.id === id);
    if (defaultType) return defaultType;
    return this.provider.getById(id);
  }

  async createCustomType(
    name: string,
    icon: string,
    options?: { km?: number; days?: number; vehicleId?: string },
  ): Promise<string> {
    return this.provider.create({
      name,
      icon,
      isCustom: true,
      vehicleId: options?.vehicleId,
      defaultIntervalKm: options?.km,
      defaultIntervalDays: options?.days,
    });
  }

  async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> {
    if (DEFAULT_REMINDER_TYPES.some((t) => t.id === id)) {
      throw new Error('Cannot update default reminder types.');
    }
    await this.provider.update(id, updates);
  }

  async delete(id: string): Promise<void> {
    if (DEFAULT_REMINDER_TYPES.some((t) => t.id === id)) {
      throw new Error('Cannot delete default reminder types.');
    }
    await this.provider.delete(id);
  }
}
