import { type Transaction } from 'dexie';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getAuthSessionGeneration } from '../authSession';
import { db } from '../firebase';
import localDb, {
  reminderTypesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from '../localDb';

class StaleReminderTypeSessionError extends Error {
  constructor() {
    super('ReminderType snapshot belongs to a stale auth session.');
    this.name = 'StaleReminderTypeSessionError';
  }
}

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

  private assertCurrentSession(
    isCurrentSession: () => boolean,
    transaction?: Transaction,
  ): void {
    if (isCurrentSession()) return;

    // Use the transaction passed by Dexie rather than Promise-local
    // Dexie.currentTransaction. This remains reliable across async callbacks
    // and wrappers that may not preserve Dexie's promise-local context.
    transaction?.abort();
    throw new StaleReminderTypeSessionError();
  }

  private async persistRemoteType(
    remoteId: string,
    data: Record<string, unknown>,
    isCurrentSession: () => boolean,
  ): Promise<void> {
    this.assertCurrentSession(isCurrentSession);

    await localDb.transaction(
      'rw',
      [reminderTypesTable, syncIdentityMapTable, syncOutboxTable, vehiclesTable],
      async (transaction) => {
        // Bind every table operation to this exact transaction. This avoids
        // relying on ambient Promise-local transaction context during async work.
        const reminderTypes = transaction.table('reminderTypes');
        const identityMap = transaction.table('syncIdentityMap');
        const outbox = transaction.table('syncOutbox');
        const vehicles = transaction.table('vehicles');
        // Check after every asynchronous read/write boundary. Abort the exact
        // transaction passed by Dexie, including an identity-map write made earlier.
        this.assertCurrentSession(isCurrentSession, transaction);
        const existing = await identityMap
          .where('[userId+entityType+remoteId]')
          .equals([this.userId, 'reminderType', remoteId])
          .first();
        this.assertCurrentSession(isCurrentSession, transaction);
        const localId = existing?.localId ?? remoteId;

        if (!existing) {
          const now = new Date();
          const identityWrite = identityMap.add({
            userId: this.userId,
            entityType: 'reminderType',
            localId,
            remoteId,
            createdAt: now,
            updatedAt: now,
          });
          // Check before awaiting: request completion may run after the IDB
          // transaction has already become inactive and cannot be rolled back.
          this.assertCurrentSession(isCurrentSession, transaction);
          await identityWrite;
          this.assertCurrentSession(isCurrentSession, transaction);
        }

        const unresolvedOperations = await outbox
          .where('userId')
          .equals(this.userId)
          .filter((operation) =>
            operation.entityType === 'reminderType' &&
            operation.localId === localId &&
            operation.status !== 'acknowledged' &&
            operation.status !== 'superseded',
          )
          .toArray();
        this.assertCurrentSession(isCurrentSession, transaction);

        let localVehicleId = typeof data.vehicleId === 'string' ? data.vehicleId : undefined;
        if (localVehicleId) {
          const vehicleIdentity = await identityMap
            .where('[userId+entityType+remoteId]')
            .equals([this.userId, 'vehicle', localVehicleId])
            .first();
          this.assertCurrentSession(isCurrentSession, transaction);
          if (vehicleIdentity) localVehicleId = vehicleIdentity.localId;
        }

        // A cloud snapshot must never overwrite an unresolved local mutation.
        // The local row already contains the user's intended state; the outbox
        // worker will deliver it and the next authoritative snapshot can converge.
        if (unresolvedOperations.length === 0) {
          const typeWrite = reminderTypes.put({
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
          this.assertCurrentSession(isCurrentSession, transaction);
          await typeWrite;
          this.assertCurrentSession(isCurrentSession, transaction);
        }

        // Vehicle snapshots can arrive before the ReminderType identity. Keep
        // interval keys canonical even when the type row has pending local intent.
        if (localId !== remoteId) {
          const vehicleRows = await vehicles.where('userId').equals(this.userId).toArray();
          this.assertCurrentSession(isCurrentSession, transaction);
          for (const vehicle of vehicleRows) {
            const intervals = vehicle.reminderIntervals;
            if (!vehicle.id || !intervals || !(remoteId in intervals)) continue;
            const normalized = { ...intervals };
            if (!(localId in normalized)) normalized[localId] = intervals[remoteId];
            delete normalized[remoteId];
            const vehicleWrite = vehicles.update(vehicle.id, { reminderIntervals: normalized });
            this.assertCurrentSession(isCurrentSession, transaction);
            await vehicleWrite;
            this.assertCurrentSession(isCurrentSession, transaction);
          }
        }
      },
    );

    this.assertCurrentSession(isCurrentSession);
  }


  /**
   * A server-confirmed query snapshot is complete for this owner-scoped query.
   * Remove only mapped custom rows absent from it and without unresolved local
   * intent. Keep identity mappings so a later reappearance reuses the same key.
   */
  private async reconcileRemoteRemovals(
    remoteIds: Set<string>,
    isCurrentSession: () => boolean,
  ): Promise<void> {
    this.assertCurrentSession(isCurrentSession);
    await localDb.transaction(
      'rw',
      [reminderTypesTable, syncIdentityMapTable, syncOutboxTable],
      async (transaction) => {
        // Use transaction-bound tables so every operation is guaranteed to
        // participate in the transaction that the session fence can abort.
        const reminderTypes = transaction.table('reminderTypes');
        const identityMap = transaction.table('syncIdentityMap');
        const outbox = transaction.table('syncOutbox');
        this.assertCurrentSession(isCurrentSession, transaction);
        const identities = await identityMap
          .where('userId')
          .equals(this.userId)
          .filter((identity) => identity.entityType === 'reminderType')
          .toArray();
        this.assertCurrentSession(isCurrentSession, transaction);

        for (const identity of identities) {
          this.assertCurrentSession(isCurrentSession, transaction);
          if (remoteIds.has(identity.remoteId)) continue;

          const unresolvedOperations = await outbox
            .where('userId')
            .equals(this.userId)
            .filter((operation) =>
              operation.entityType === 'reminderType' &&
              operation.localId === identity.localId &&
              operation.status !== 'acknowledged' &&
              operation.status !== 'superseded',
            )
            .toArray();
          this.assertCurrentSession(isCurrentSession, transaction);
          if (unresolvedOperations.length > 0) continue;

          const localType = await reminderTypes.get(identity.localId);
          this.assertCurrentSession(isCurrentSession, transaction);
          if (
            localType &&
            localType.userId === this.userId &&
            localType.isCustom
          ) {
            const deleteWrite = reminderTypes.delete(identity.localId);
            this.assertCurrentSession(isCurrentSession, transaction);
            await deleteWrite;
            this.assertCurrentSession(isCurrentSession, transaction);
          }
        }
      },
    );
    this.assertCurrentSession(isCurrentSession);
  }

  public subscribeRemoteSnapshots(): () => void {
    let unsubscribe = () => {};
    let active = true;
    const sessionGeneration = getAuthSessionGeneration();
    const isCurrentSession = () =>
      active && sessionGeneration === getAuthSessionGeneration();

    try {
      const q = query(
        collection(db, 'reminderTypes'),
        where('userId', '==', this.userId),
      );
      unsubscribe = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
        if (!isCurrentSession() || snapshot.metadata.fromCache) return;

        // Firestore QuerySnapshot.docs is the complete result for this query,
        // not only the changed documents. Decode every document before treating
        // absence as authoritative; malformed data must fail closed.
        const processSnapshot = async () => {
          this.assertCurrentSession(isCurrentSession);
          const decodedDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
          let decodingError: unknown;

          for (const item of snapshot.docs) {
            this.assertCurrentSession(isCurrentSession);
            try {
              decodedDocs.push({ id: item.id, data: item.data() });
            } catch (error) {
              decodingError ??= error;
            }
          }

          await Promise.all(decodedDocs.map(({ id, data }) =>
            this.persistRemoteType(id, data, isCurrentSession),
          ));
          this.assertCurrentSession(isCurrentSession);

          if (decodingError) throw decodingError;
          // A snapshot containing local pending Firestore writes is not a safe
          // basis for deleting rows based on query absence.
          if (snapshot.metadata.hasPendingWrites) return;

          await this.reconcileRemoteRemovals(
            new Set(decodedDocs.map(({ id }) => id)),
            isCurrentSession,
          );
        };

        this.snapshotQueue = this.snapshotQueue
          .then(processSnapshot)
          .catch((error) => {
            // A session change can make Dexie surface its native AbortError
            // instead of our sentinel. Stale callbacks are expected and silent.
            if (!isCurrentSession()) return;
            if (!(error instanceof StaleReminderTypeSessionError)) {
              console.error('Unable to persist ReminderType cloud snapshot:', error);
            }
          });
      });
    } catch (error) {
      console.error('Unable to subscribe to ReminderType cloud snapshots:', error);
    }

    return () => {
      active = false;
      unsubscribe();
    };
  }
}

