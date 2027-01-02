import {
  reminderTypesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
  type LocalVehicle,
} from './localDb';
import localDb from './localDb';
import { mapFirestoreVehicleToLocal } from '../utils/vehicleSyncMapper';
import { readVehicleRevision } from './vehicleRevision';
import { getAuthSessionGeneration } from './authSession';
import { auth } from './firebase';

export interface FirestoreVehicleSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface VehicleSnapshotMaterializationOptions {
  /** Atomically supersede this blocked Vehicle update before applying its snapshot. */
  discardOperationId?: string;
  /** Session generation captured before the authoritative Firestore read. */
  expectedSessionGeneration?: number;
  /** Require this remote Vehicle to be actually inserted/updated in the same transaction. */
  requireAppliedRemoteId?: string;
  /** Authenticated UID expected to own the local and remote Vehicle. */
  expectedUserId?: string;
}

function assertCurrentSession(expectedGeneration: number, expectedUserId?: string): void {
  if (
    !Number.isSafeInteger(expectedGeneration) ||
    getAuthSessionGeneration() !== expectedGeneration ||
    (expectedUserId !== undefined && auth.currentUser?.uid !== expectedUserId)
  ) {
    throw new Error('Vehicle conflict resolution was fenced by an auth session change.');
  }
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
  options: VehicleSnapshotMaterializationOptions = {},
): Promise<VehicleMaterializationResult> {
  if (!userId.trim()) throw new Error('Vehicle materialization requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle materialization requires a valid timestamp.');
  }

  if (options.discardOperationId) {
    if (
      options.expectedSessionGeneration === undefined ||
      !options.requireAppliedRemoteId ||
      !options.expectedUserId
    ) {
      throw new Error('Discard materialization requires a session generation and target remote ID.');
    }
    if (snapshots.length !== 1 || snapshots[0]?.id !== options.requireAppliedRemoteId) {
      throw new Error('Discard materialization requires exactly its target Vehicle snapshot.');
    }
    if ((snapshots[0]?.data.lifecycle ?? 'active') !== 'active') {
      throw new Error('Cannot discard a Vehicle conflict against a deleting remote Vehicle.');
    }
    assertCurrentSession(options.expectedSessionGeneration, options.expectedUserId);
  } else if (
    options.requireAppliedRemoteId ||
    (options.expectedSessionGeneration === undefined) !== (options.expectedUserId === undefined)
  ) {
    throw new Error('Vehicle snapshot session fencing requires both a generation and authenticated UID.');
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
    [vehiclesTable, reminderTypesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      if (options.discardOperationId) {
        const expectedGeneration = options.expectedSessionGeneration!;
        assertCurrentSession(expectedGeneration, options.expectedUserId);
        const operation = await syncOutboxTable
          .where('operationId')
          .equals(options.discardOperationId)
          .first();
        assertCurrentSession(expectedGeneration, options.expectedUserId);
        if (!operation || operation.userId !== userId) {
          throw new Error('Vehicle conflict operation does not belong to this account.');
        }
        if (operation.entityType !== 'vehicle' || operation.operationType !== 'update') {
          throw new Error('Only blocked Vehicle update operations can be discarded.');
        }
        if (
          operation.remoteId !== options.requireAppliedRemoteId ||
          operation.status !== 'blocked' &&
            !(operation.status === 'superseded' && operation.resolution === 'discard')
        ) {
          throw new Error('Vehicle conflict operation is no longer eligible for Discard.');
        }
        if (operation.claimToken || operation.claimedAt || operation.leaseExpiresAt) {
          throw new Error('Blocked Vehicle operation still has active claim metadata.');
        }
        if (operation.status === 'blocked') {
          const identity = await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'vehicle', operation.remoteId])
            .first();
          if (!identity || identity.localId !== operation.localId) {
            throw new Error('Vehicle conflict operation has no matching local identity.');
          }
          const localId = isValidLocalId(identity.localId);
          const localVehicle = await vehiclesTable.get(localId);
          if (!localVehicle || (localVehicle.userId ?? 'local') !== userId) {
            throw new Error('Vehicle conflict operation has no matching account-owned local row.');
          }
          const snapshotRevision = readVehicleRevision(normalized[0].data.revision);
          if (
            operation.baseRevision === undefined ||
            !Number.isSafeInteger(operation.baseRevision) ||
            snapshotRevision < operation.baseRevision
          ) {
            throw new Error('Authoritative Vehicle snapshot is older than the blocked operation base revision.');
          }

          const accountOperations = await syncOutboxTable
            .where('userId')
            .equals(userId)
            .toArray();
          assertCurrentSession(expectedGeneration, options.expectedUserId);
          const descendants = new Set<string>();
          let frontier = [operation.operationId];
          while (frontier.length > 0) {
            const next: string[] = [];
            for (const candidate of accountOperations) {
              if (
                !descendants.has(candidate.operationId) &&
                (candidate.dependsOnOperationIds ?? []).some((dependency) => frontier.includes(dependency))
              ) {
                descendants.add(candidate.operationId);
                next.push(candidate.operationId);
              }
            }
            frontier = next;
          }
          const unresolvedDescendants = accountOperations.filter((candidate) =>
            descendants.has(candidate.operationId) &&
            candidate.status !== 'acknowledged' &&
            candidate.status !== 'superseded',
          );
          if (unresolvedDescendants.length > 0) {
            throw new Error(
              `Cannot discard Vehicle operation while dependent work remains unresolved: ${unresolvedDescendants.map((item) => item.operationId).join(', ')}.`,
            );
          }

          if (typeof operation.sequence !== 'number') {
            throw new Error('Vehicle conflict operation is missing its durable sequence.');
          }
          await syncOutboxTable.update(operation.sequence, {
            status: 'superseded',
            resolution: 'discard',
            resolvedAt: new Date(now.getTime()),
            nextAttemptAt: undefined,
            claimToken: undefined,
            claimedAt: undefined,
            leaseExpiresAt: undefined,
          });
          assertCurrentSession(expectedGeneration, options.expectedUserId);
        }
      }

      if (!options.discardOperationId && options.expectedSessionGeneration !== undefined) {
        assertCurrentSession(options.expectedSessionGeneration, options.expectedUserId);
      }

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

      // A ReminderType snapshot may have arrived before this Vehicle identity.
      // Once the parent is materialized, normalize only the child's local FK in
      // this same transaction; never replace the rest of a row protected by
      // unresolved ReminderType outbox intent.
      const activeRemoteVehicleIds = new Set(
        normalized
          .filter((snapshot) => snapshot.lifecycle === 'active')
          .map((snapshot) => snapshot.id),
      );
      if (activeRemoteVehicleIds.size > 0) {
        const [vehicleIdentities, localVehicles, accountReminderTypes] = await Promise.all([
          syncIdentityMapTable
            .where('userId')
            .equals(userId)
            .filter((identity) =>
              identity.entityType === 'vehicle' &&
              identity.remoteDeleted !== true &&
              activeRemoteVehicleIds.has(identity.remoteId),
            )
            .toArray(),
          vehiclesTable.where('userId').equals(userId).toArray(),
          reminderTypesTable.where('userId').equals(userId).toArray(),
        ]);
        const localVehicleIds = new Set(
          localVehicles
            .filter((vehicle) => vehicle.id !== undefined && vehicle.lifecycle !== 'deleting')
            .map((vehicle) => String(vehicle.id)),
        );
        const localIdByRemoteVehicleId = new Map<string, string>();
        for (const identity of vehicleIdentities) {
          const localId = isValidLocalId(identity.localId);
          if (localVehicleIds.has(String(localId))) {
            localIdByRemoteVehicleId.set(identity.remoteId, String(localId));
          }
        }

        for (const reminderType of accountReminderTypes) {
          if (
            !reminderType.isCustom ||
            !reminderType.id ||
            typeof reminderType.vehicleId !== 'string'
          ) {
            continue;
          }
          const localVehicleId = localIdByRemoteVehicleId.get(reminderType.vehicleId);
          if (!localVehicleId || localVehicleId === reminderType.vehicleId) continue;
          await reminderTypesTable.update(reminderType.id, { vehicleId: localVehicleId });
        }
      }

      if (options.requireAppliedRemoteId) {
        if (result.inserted + result.updated !== 1) {
          throw new Error('Discard could not safely materialize the authoritative Vehicle snapshot.');
        }
        assertCurrentSession(options.expectedSessionGeneration!, options.expectedUserId);
      } else if (options.expectedSessionGeneration !== undefined) {
        assertCurrentSession(options.expectedSessionGeneration, options.expectedUserId);
      }
    },
  );

  return result;
}
