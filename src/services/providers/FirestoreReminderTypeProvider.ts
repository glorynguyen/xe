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

  // Serialize asynchronous callbacks so an older complete snapshot cannot finish
  // after a newer one and remove data that the newer snapshot has restored.
  private snapshotQueue: Promise<void> = Promise.resolve();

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
            operation.status !== 'acknowledged' &&
            operation.status !== 'superseded',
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


  /**
   * A server-confirmed query snapshot is complete for this owner-scoped query.
   * Remove only mapped custom rows absent from it and without unresolved local
   * intent. Keep identity mappings so a later reappearance reuses the same key.
   */
  private async reconcileRemoteRemovals(remoteIds: Set<string>): Promise<void> {
    await localDb.transaction(
      'rw',
      [reminderTypesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const identities = await syncIdentityMapTable
          .where('userId')
          .equals(this.userId)
          .filter((identity) => identity.entityType === 'reminderType')
          .toArray();

        for (const identity of identities) {
          if (remoteIds.has(identity.remoteId)) continue;

          const unresolvedOperations = await syncOutboxTable
            .where('userId')
            .equals(this.userId)
            .filter((operation) =>
              operation.entityType === 'reminderType' &&
              operation.localId === identity.localId &&
              operation.status !== 'acknowledged' &&
              operation.status !== 'superseded',
            )
            .toArray();
          if (unresolvedOperations.length > 0) continue;

          const localType = await reminderTypesTable.get(identity.localId);
          if (
            localType &&
            localType.userId === this.userId &&
            localType.isCustom
          ) {
            await reminderTypesTable.delete(identity.localId);
          }
        }
      },
    );
  }

  public subscribeRemoteSnapshots(): () => void {
    let unsubscribe = () => {};

    try {
      const q = query(
        collection(db, 'reminderTypes'),
        where('userId', '==', this.userId),
      );
      unsubscribe = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
        if (snapshot.metadata.fromCache) return;

        // Firestore QuerySnapshot.docs is the complete result for this query,
        // not only the changed documents. Decode every document before treating
        // absence as authoritative; malformed data must fail closed.
        const processSnapshot = async () => {
          const decodedDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
          let decodingError: unknown;

          for (const item of snapshot.docs) {
            try {
              decodedDocs.push({ id: item.id, data: item.data() });
            } catch (error) {
              decodingError ??= error;
            }
          }

          await Promise.all(decodedDocs.map(({ id, data }) => this.persistRemoteType(id, data)));

          if (decodingError) throw decodingError;
          // A snapshot containing local pending Firestore writes is not a safe
          // basis for deleting rows based on query absence.
          if (snapshot.metadata.hasPendingWrites) return;

          await this.reconcileRemoteRemovals(new Set(decodedDocs.map(({ id }) => id)));
        };

        this.snapshotQueue = this.snapshotQueue
          .then(processSnapshot)
          .catch((error) => {
            console.error('Unable to persist ReminderType cloud snapshot:', error);
          });
      });
    } catch (error) {
      console.error('Unable to subscribe to ReminderType cloud snapshots:', error);
    }

    return () => unsubscribe();
  }
}
