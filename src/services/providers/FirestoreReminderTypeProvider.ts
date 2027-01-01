import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import localDb, {
  reminderTypesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from '../localDb';

/**
 * Firestore is an inbound snapshot source only. User mutations must go through
 * IndexedDBReminderTypeProvider so local state and durable outbox intent commit
 * together before the account worker delivers them.
 */
export class FirestoreReminderTypeSnapshotProvider {
  private readonly userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreReminderTypeSnapshotProvider requires a user ID.');
    }
    this.userId = userId;
  }

  private async persistRemoteType(remoteId: string, data: Record<string, unknown>): Promise<void> {
    await localDb.transaction(
      'rw',
      [reminderTypesTable, syncIdentityMapTable, syncOutboxTable, vehiclesTable],
      async () => {
        const existing = await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([this.userId, 'reminderType', remoteId])
          .first();
        const localId = existing?.localId ?? remoteId;

        if (!existing) {
          const now = new Date();
          await syncIdentityMapTable.add({
            userId: this.userId,
            entityType: 'reminderType',
            localId,
            remoteId,
            createdAt: now,
            updatedAt: now,
          });
        }

        const unresolvedOperations = await syncOutboxTable
          .where('userId')
          .equals(this.userId)
          .filter((operation) =>
            operation.entityType === 'reminderType' &&
            operation.localId === localId &&
            operation.status !== 'acknowledged',
          )
          .toArray();

        let localVehicleId = typeof data.vehicleId === 'string' ? data.vehicleId : undefined;
        if (localVehicleId) {
          const vehicleIdentity = await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([this.userId, 'vehicle', localVehicleId])
            .first();
          if (vehicleIdentity) localVehicleId = vehicleIdentity.localId;
        }

        // A cloud snapshot must never overwrite an unresolved local mutation.
        // The local row already contains the user's intended state; the outbox
        // worker will deliver it and the next authoritative snapshot can converge.
        if (unresolvedOperations.length === 0) {
          await reminderTypesTable.put({
            id: localId,
            userId: this.userId,
            name: String(data.name ?? ''),
            icon: typeof data.icon === 'string' ? data.icon : undefined,
            isCustom: true,
            vehicleId: localVehicleId,
            defaultIntervalKm: typeof data.defaultIntervalKm === 'number'
              ? data.defaultIntervalKm
              : undefined,
            defaultIntervalDays: typeof data.defaultIntervalDays === 'number'
              ? data.defaultIntervalDays
              : undefined,
          });
        }

        // Vehicle snapshots can arrive before the ReminderType identity. Keep
        // interval keys canonical even when the type row has pending local intent.
        if (localId !== remoteId) {
          const vehicles = await vehiclesTable.where('userId').equals(this.userId).toArray();
          for (const vehicle of vehicles) {
            const intervals = vehicle.reminderIntervals;
            if (!vehicle.id || !intervals || !(remoteId in intervals)) continue;
            const normalized = { ...intervals };
            if (!(localId in normalized)) normalized[localId] = intervals[remoteId];
            delete normalized[remoteId];
            await vehiclesTable.update(vehicle.id, { reminderIntervals: normalized });
          }
        }
      },
    );
  }

  public subscribeRemoteSnapshots(): () => void {
    let unsubscribe = () => {};
    let cancelled = false;

    void (async () => {
      try {
        const q = query(
          collection(db, 'reminderTypes'),
          where('userId', '==', this.userId),
        );
        const stop = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          void Promise.all(snapshot.docs.map(async (item) => {
            await this.persistRemoteType(item.id, item.data());
          })).catch((error) => {
            console.error('Unable to persist ReminderType cloud snapshot:', error);
          });
        });
        if (cancelled) {
          stop();
        } else {
          unsubscribe = stop;
        }
      } catch (error) {
        console.error('Unable to subscribe to ReminderType cloud snapshots:', error);
      }
    })();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }
}
