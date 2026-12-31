import { doc, getDocFromServer } from 'firebase/firestore';
import { auth, db } from './firebase';
import { getAuthSessionGeneration } from './authSession';
import { syncOutboxTable } from './localDb';
import {
  materializeVehicleSnapshot,
  type VehicleMaterializationResult,
} from './vehicleSnapshotReconciliation';
import { readVehicleRevision } from './vehicleRevision';

export interface DiscardBlockedVehicleOperationOptions {
  userId: string;
  operationId: string;
  /** Captured before the authenticated user starts conflict resolution. */
  expectedSessionGeneration: number;
  now?: Date;
}

export interface DiscardBlockedVehicleOperationResult {
  status: 'discarded' | 'already-discarded';
  operationId: string;
  remoteId: string;
  remoteRevision: number;
  materialization: VehicleMaterializationResult;
}

function assertCurrentSession(expectedGeneration: number, userId: string): void {
  if (
    !Number.isSafeInteger(expectedGeneration) ||
    getAuthSessionGeneration() !== expectedGeneration ||
    auth.currentUser?.uid !== userId
  ) {
    throw new Error('Vehicle conflict resolution was fenced by an auth session change.');
  }
}

/**
 * Discard is a two-phase operation with one atomic local commit:
 *
 * 1. Read the blocked operation from Dexie to resolve its stable remote ID.
 * 2. Fetch the authoritative Vehicle from the Firestore server (never cache).
 * 3. In one Dexie transaction, revalidate the operation/session, supersede the
 *    immutable intent, and materialize that exact snapshot.
 *
 * If the server read fails, the session changes, a dependent operation remains
 * unresolved, or the snapshot cannot be applied without regression, no local
 * resolution is committed. A later remote write may still occur after the
 * server read; the normal owner-scoped snapshot listener will converge it.
 */
export async function discardBlockedVehicleOperation({
  userId,
  operationId,
  expectedSessionGeneration,
  now = new Date(),
}: DiscardBlockedVehicleOperationOptions): Promise<DiscardBlockedVehicleOperationResult> {
  if (!userId.trim()) throw new Error('Vehicle conflict resolution requires an account ID.');
  if (!operationId.trim()) throw new Error('Vehicle conflict resolution requires an operation ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle conflict resolution requires a valid timestamp.');
  }
  assertCurrentSession(expectedSessionGeneration, userId);

  const operation = await syncOutboxTable
    .where('operationId')
    .equals(operationId)
    .first();
  assertCurrentSession(expectedSessionGeneration, userId);

  if (!operation || operation.userId !== userId) {
    throw new Error('Vehicle conflict operation does not belong to this account.');
  }
  if (operation.entityType !== 'vehicle' || operation.operationType !== 'update') {
    throw new Error('Only Vehicle update conflicts can be discarded.');
  }
  const alreadyDiscarded = operation.status === 'superseded' && operation.resolution === 'discard';
  if (operation.status !== 'blocked' && !alreadyDiscarded) {
    throw new Error('Only a blocked Vehicle operation can be discarded.');
  }
  if (operation.claimToken || operation.claimedAt || operation.leaseExpiresAt) {
    throw new Error('Vehicle conflict operation still has active claim metadata.');
  }

  const snapshot = await getDocFromServer(doc(db, 'vehicles', operation.remoteId));
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!snapshot.exists()) {
    throw new Error('The authoritative Vehicle no longer exists; Discard requires explicit deletion reconciliation.');
  }
  const data = snapshot.data();
  if (data.userId !== userId) {
    throw new Error('The authoritative Vehicle belongs to another account.');
  }
  if ((data.lifecycle ?? 'active') !== 'active') {
    throw new Error('Cannot discard a Vehicle conflict while remote deletion is in progress.');
  }
  const remoteRevision = readVehicleRevision(data.revision);

  const materialization = await materializeVehicleSnapshot(
    userId,
    [{ id: snapshot.id, data }],
    now,
    {
      discardOperationId: operationId,
      expectedSessionGeneration,
      requireAppliedRemoteId: snapshot.id,
      expectedUserId: userId,
    },
  );

  // A Firestore listener may have delivered a newer snapshot while the blocked
  // operation still existed; that listener would correctly skip it. Re-read
  // after the atomic local resolution so that skipped event cannot leave this
  // device behind. The listener handles writes that occur after this read.
  let latestRevision = remoteRevision;
  try {
    assertCurrentSession(expectedSessionGeneration, userId);
    const latestSnapshot = await getDocFromServer(doc(db, 'vehicles', operation.remoteId));
    assertCurrentSession(expectedSessionGeneration, userId);
    if (latestSnapshot.exists()) {
      const latestData = latestSnapshot.data();
      if (latestData.userId === userId) {
        const candidateRevision = readVehicleRevision(latestData.revision);
        if (candidateRevision > remoteRevision) {
          await materializeVehicleSnapshot(
            userId,
            [{ id: latestSnapshot.id, data: latestData }],
            now,
            {
              expectedSessionGeneration,
              expectedUserId: userId,
            },
          );
          latestRevision = candidateRevision;
        }
      }
    }
  } catch {
    // The initial Discard already committed atomically. A failed best-effort
    // refresh must not report that completed resolution as a failure.
  }

  return {
    status: alreadyDiscarded ? 'already-discarded' : 'discarded',
    operationId,
    remoteId: snapshot.id,
    remoteRevision: latestRevision,
    materialization,
  };
}
