import {
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
  type LocalVehicle,
} from './localDb';
import localDb from './localDb';
import { mapFirestoreVehicleToLocal } from '../utils/vehicleSyncMapper';
import { readVehicleRevision } from './vehicleRevision';

export interface FirestoreVehicleSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface VehicleMaterializationResult {
  inserted: number;
  updated: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  ignoredDeleting: number;
}

function timestampMillis(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'string') {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const parsed = value.toDate();
    return parsed instanceof Date && Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
  }
  return null;
}

function matchesLegacyVehicle(
  local: LocalVehicle,
  remote: Record<string, unknown>,
): boolean {
  const localCreatedAt = timestampMillis(local.createdAt);
  const remoteCreatedAt = timestampMillis(remote.createdAt);
  const localModel = (local.model ?? '').trim();
  const remoteModel = (typeof remote.model === 'string' ? remote.model : '').trim();
  // Nickname is user-editable and may have changed directly in Firestore before
  // offline-first sync was introduced. Require a real model value and use stable
  // attributes plus the exact creation timestamp for conservative reconciliation.
  return localModel.length > 0 && localModel === remoteModel &&
    (local.year ?? null) === (remote.year ?? null) &&
    localCreatedAt !== null &&
    remoteCreatedAt !== null &&
    localCreatedAt === remoteCreatedAt;
}

const isValidLocalId = (value: string): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) {
    throw new Error(`Vehicle identity contains an invalid local ID: ${value}`);
  }
  return id;
};

/**
 * Materializes one owner-scoped Firestore snapshot into Dexie.
 *
 * This is intentionally a one-way cache operation: it never creates Firestore
 * documents, acknowledges outbox work, or activates replay. Any non-acknowledged
 * local intent wins over the incoming snapshot so a remote refresh cannot erase
 * a user's pending offline changes.
 */
export async function materializeVehicleSnapshot(
  userId: string,
  snapshots: FirestoreVehicleSnapshot[],
  now = new Date(),
): Promise<VehicleMaterializationResult> {
  if (!userId.trim()) throw new Error('Vehicle materialization requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle materialization requires a valid timestamp.');
  }

  const seenRemoteIds = new Set<string>();
  const normalized = snapshots.map((snapshot) => {
    if (!snapshot.id.trim() || seenRemoteIds.has(snapshot.id)) {
      throw new Error('Vehicle snapshot contains an empty or duplicate remote ID.');
    }
    seenRemoteIds.add(snapshot.id);
    if (snapshot.data.userId !== userId) {
      throw new Error(`Remote Vehicle ${snapshot.id} is not owned by account ${userId}.`);
    }
    const lifecycle = snapshot.data.lifecycle ?? 'active';
    if (lifecycle !== 'active' && lifecycle !== 'deleting') {
      throw new Error(`Remote Vehicle ${snapshot.id} has an unsupported lifecycle.`);
    }
    readVehicleRevision(snapshot.data.revision);
    return { ...snapshot, lifecycle };
  });

  const result: VehicleMaterializationResult = {
    inserted: 0,
    updated: 0,
    skippedPending: 0,
    skippedStale: 0,
    skippedUnmapped: 0,
    ignoredDeleting: 0,
  };

  await localDb.transaction(
    'rw',
    [vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const reminderTypeIdMap = new Map(
        identities
          .filter((identity) => identity.entityType === 'reminderType')
          .map((identity) => [identity.remoteId, identity.localId]),
      );
      const mappedLocalVehicleIds = new Set(
        identities
          .filter((identity) => identity.entityType === 'vehicle')
          .map((identity) => identity.localId),
      );
      const accountVehicles = await vehiclesTable.where('userId').equals(userId).toArray();
      for (const snapshot of normalized) {
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([userId, 'vehicle', snapshot.id])
          .first();

        if (snapshot.lifecycle === 'deleting') {
          // Keep the cache aligned with the Firestore provider's hidden tombstone.
          // Pending local intent wins; otherwise mark the local row hidden without
          // enqueueing another delete operation or touching child records.
          if (!identity) {
            result.ignoredDeleting += 1;
            continue;
          }
          const localId = isValidLocalId(identity.localId);
          const pendingOperations = await syncOutboxTable
            .where('userId').equals(userId)
            .filter((operation) =>
              operation.entityType === 'vehicle' &&
              operation.localId === identity.localId &&
              operation.status !== 'acknowledged' && operation.status !== 'superseded',
            )
            .count();
          if (pendingOperations > 0) {
            result.skippedPending += 1;
            continue;
          }
          const localVehicle = await vehiclesTable.get(localId);
          if (localVehicle && (localVehicle.userId ?? 'local') !== userId) {
            throw new Error(
              `Vehicle identity ${snapshot.id} points to a row owned by another account.`,
            );
          }
          const tombstoneRevision = readVehicleRevision(snapshot.data.revision);
          if (tombstoneRevision < (identity.remoteRevision ?? 0)) {
            result.skippedStale += 1;
            continue;
          }
          if (localVehicle && tombstoneRevision < (localVehicle.syncRevision ?? 0)) {
            result.skippedStale += 1;
            continue;
          }
          if (localVehicle) {
            await vehiclesTable.update(localId, {
              lifecycle: 'deleting',
              syncRevision: tombstoneRevision,
            });
          }
          await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'vehicle', snapshot.id])
            .modify({
              remoteRevision: Math.max(identity.remoteRevision ?? 0, tombstoneRevision),
              remoteDeleted: true,
              updatedAt: new Date(now.getTime()),
            });
          result.ignoredDeleting += 1;
          continue;
        }

        const snapshotRevision = readVehicleRevision(snapshot.data.revision);
        if (identity?.remoteDeleted === true) {
          result.skippedStale += 1;
          continue;
        }
        if (identity?.remoteRevision !== undefined && snapshotRevision < identity.remoteRevision) {
          result.skippedStale += 1;
          continue;
        }

        if (!identity) {
          // A durable outbox row without its matching identity is an inconsistent
          // state. Fail closed rather than creating a second local representation.
          const orphanedIntent = await syncOutboxTable
            .where('userId')
            .equals(userId)
            .filter(
              (operation) =>
                operation.entityType === 'vehicle' &&
                operation.remoteId === snapshot.id &&
                operation.status !== 'acknowledged' && operation.status !== 'superseded',
            )
            .first();
          if (orphanedIntent) {
            result.skippedPending += 1;
            continue;
          }
          // Reconcile only an exact, unique legacy fingerprint. An unrelated
          // unclaimed local Vehicle must not block every other cloud Vehicle.
          const candidates = accountVehicles.filter(
            (vehicle) =>
              vehicle.id != null &&
              !mappedLocalVehicleIds.has(String(vehicle.id)) &&
              matchesLegacyVehicle(vehicle, snapshot.data),
          );
          if (candidates.length > 1) {
            result.skippedUnmapped += 1;
            continue;
          }
          if (candidates.length === 1) {
            const candidate = candidates[0];
            const localId = candidate.id!;
            const pendingOperations = await syncOutboxTable
              .where('userId').equals(userId)
              .filter((operation) =>
                operation.entityType === 'vehicle' &&
                operation.localId === String(localId) &&
                operation.status !== 'acknowledged' && operation.status !== 'superseded',
              )
              .count();
            if (pendingOperations > 0) {
              result.skippedPending += 1;
              continue;
            }
            const timestamp = new Date(now.getTime());
            await syncIdentityMapTable.add({
              userId,
              entityType: 'vehicle',
              localId: String(localId),
              remoteId: snapshot.id,
              remoteRevision: snapshotRevision,
              remoteDeleted: false,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
            mappedLocalVehicleIds.add(String(localId));
            const localVehicle = mapFirestoreVehicleToLocal(
              snapshot.data,
              userId,
              reminderTypeIdMap,
              now,
            );
            await vehiclesTable.update(localId, localVehicle as Partial<LocalVehicle>);
            result.updated += 1;
            continue;
          }

          const localVehicle = mapFirestoreVehicleToLocal(
            snapshot.data,
            userId,
            reminderTypeIdMap,
            now,
          );
          const localId = await vehiclesTable.add(localVehicle);
          const timestamp = new Date(now.getTime());
          await syncIdentityMapTable.add({
            userId,
            entityType: 'vehicle',
            localId: String(localId),
            remoteId: snapshot.id,
            remoteRevision: snapshotRevision,
            remoteDeleted: false,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          mappedLocalVehicleIds.add(String(localId));
          result.inserted += 1;
          continue;
        }

        const localId = isValidLocalId(identity.localId);
        const localVehicle = await vehiclesTable.get(localId);
        const pendingOperations = await syncOutboxTable
          .where('userId').equals(userId)
          .filter((operation) =>
            operation.entityType === 'vehicle' &&
            operation.localId === identity.localId &&
            operation.status !== 'acknowledged' && operation.status !== 'superseded',
          )
          .count();

        if (pendingOperations > 0) {
          result.skippedPending += 1;
          continue;
        }

        const remoteVehicle = mapFirestoreVehicleToLocal(
          snapshot.data,
          userId,
          reminderTypeIdMap,
          now,
        );

        if (!localVehicle) {
          // Identity survives cache eviction. Recreate the same local key instead
          // of allocating a new key and leaving the identity pointing nowhere.
          await vehiclesTable.add(remoteVehicle, localId);
          await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'vehicle', snapshot.id])
            .modify({
              remoteRevision: snapshotRevision,
              remoteDeleted: false,
              updatedAt: new Date(now.getTime()),
            });
          result.inserted += 1;
          continue;
        }
        if ((localVehicle.userId ?? 'local') !== userId) {
          throw new Error(
            `Vehicle identity ${snapshot.id} points to a row owned by another account.`,
          );
        }
        if (remoteVehicle.syncRevision! < (localVehicle.syncRevision ?? 0)) {
          result.skippedStale += 1;
          continue;
        }

        await vehiclesTable.update(localId, remoteVehicle as Partial<LocalVehicle>);
        await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([userId, 'vehicle', snapshot.id])
          .modify({
            remoteRevision: snapshotRevision,
            remoteDeleted: false,
            updatedAt: new Date(now.getTime()),
          });
        result.updated += 1;
      }
    },
  );

  return result;
}
