import db, { syncOutboxTable, type SyncOutboxEntry } from './localDb';
import { getAuthSessionGeneration } from './authSession';

export interface SupersedeBlockedVehicleOperationOptions {
  userId: string;
  operationId: string;
  /** Generation captured by the initiating authenticated UI action. */
  expectedSessionGeneration: number;
  now?: Date;
}

export type SupersedeBlockedVehicleOperationResult =
  | { status: 'superseded'; operation: SyncOutboxEntry }
  | { status: 'already-superseded'; operation: SyncOutboxEntry };

function assertCurrentSession(expectedGeneration: number): void {
  if (
    !Number.isSafeInteger(expectedGeneration) ||
    getAuthSessionGeneration() !== expectedGeneration
  ) {
    throw new Error('Vehicle conflict resolution was fenced by an auth session change.');
  }
}

/**
 * Atomically moves one blocked Vehicle operation into the terminal superseded
 * state. The immutable intent (operationId, payload, baseRevision and explicit
 * dependencies) is never rewritten or deleted.
 *
 * This is deliberately a low-level local primitive: callers must fetch and
 * materialize an authoritative Vehicle snapshot before presenting Discard as
 * complete. Rebase is a separate operation because it must construct a fresh
 * intent against a freshly observed remote revision.
 */
export async function supersedeBlockedVehicleOperation({
  userId,
  operationId,
  expectedSessionGeneration,
  now = new Date(),
}: SupersedeBlockedVehicleOperationOptions): Promise<SupersedeBlockedVehicleOperationResult> {
  if (!userId.trim()) throw new Error('Vehicle conflict resolution requires an account ID.');
  if (!operationId.trim()) throw new Error('Vehicle conflict resolution requires an operation ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle conflict resolution requires a valid timestamp.');
  }
  assertCurrentSession(expectedSessionGeneration);

  return db.transaction('rw', syncOutboxTable, async () => {
    assertCurrentSession(expectedSessionGeneration);
    const operation = await syncOutboxTable
      .where('operationId')
      .equals(operationId)
      .first();
    assertCurrentSession(expectedSessionGeneration);

    if (!operation) throw new Error('Vehicle conflict operation does not exist.');
    if (operation.userId !== userId) {
      throw new Error('Vehicle conflict operation belongs to another account.');
    }
    if (operation.entityType !== 'vehicle') {
      throw new Error('Only Vehicle conflict operations can be superseded by this primitive.');
    }
    if (operation.status === 'superseded') {
      return { status: 'already-superseded', operation };
    }
    if (operation.status !== 'blocked') {
      throw new Error('Only a blocked Vehicle operation can be superseded.');
    }
    if (operation.claimToken || operation.leaseExpiresAt || operation.claimedAt) {
      throw new Error('Blocked Vehicle operation still has active claim metadata.');
    }

    // Walk the explicit dependency graph, not just direct children. A live
    // descendant must be resolved first; otherwise it could remain permanently
    // waiting on an operation that is no longer eligible for delivery.
    const accountOperations = await syncOutboxTable
      .where('userId')
      .equals(userId)
      .toArray();
    assertCurrentSession(expectedSessionGeneration);

    const byId = new Map(accountOperations.map((entry) => [entry.operationId, entry]));
    const descendants = new Set<string>();
    let frontier = [operationId];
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

    const unresolvedDescendants = Array.from(descendants)
      .map((id) => byId.get(id))
      .filter((entry): entry is SyncOutboxEntry =>
        Boolean(entry && entry.status !== 'acknowledged' && entry.status !== 'superseded'),
      );
    if (unresolvedDescendants.length > 0) {
      throw new Error(
        `Cannot supersede Vehicle operation while dependent work remains unresolved: ${unresolvedDescendants.map((entry) => entry.operationId).join(', ')}.`,
      );
    }

    assertCurrentSession(expectedSessionGeneration);
    await syncOutboxTable.update(operation.sequence!, {
      status: 'superseded',
      nextAttemptAt: undefined,
      claimToken: undefined,
      claimedAt: undefined,
      leaseExpiresAt: undefined,
    });
    assertCurrentSession(expectedSessionGeneration);

    return {
      status: 'superseded',
      operation: { ...operation, status: 'superseded', nextAttemptAt: undefined },
    };
  });
}


export interface RebaseBlockedVehicleOperationOptions {
  userId: string;
  operationId: string;
  /** Fresh operation ID generated after the user confirms the rebased intent. */
  newOperationId: string;
  /** User-confirmed payload built against the latest authoritative Vehicle snapshot. */
  newPayload: Record<string, unknown>;
  /** Revision read from that authoritative snapshot; must advance the old base. */
  newBaseRevision: number;
  /** Generation captured by the initiating authenticated UI action. */
  expectedSessionGeneration: number;
  now?: Date;
}

export type RebaseBlockedVehicleOperationResult =
  | {
      status: 'rebased';
      previousOperation: SyncOutboxEntry;
      operation: SyncOutboxEntry;
    }
  | {
      status: 'already-rebased';
      previousOperation: SyncOutboxEntry;
      operation: SyncOutboxEntry;
    };

/**
 * Atomically supersedes a blocked Vehicle update and enqueues a new immutable
 * update intent against a caller-verified remote revision. This primitive does
 * not fetch Firestore or update the local Vehicle row; the caller must supply
 * a fresh authoritative revision and a user-confirmed, correctly mapped payload.
 */
export async function rebaseBlockedVehicleOperation({
  userId,
  operationId,
  newOperationId,
  newPayload,
  newBaseRevision,
  expectedSessionGeneration,
  now = new Date(),
}: RebaseBlockedVehicleOperationOptions): Promise<RebaseBlockedVehicleOperationResult> {
  if (!userId.trim()) throw new Error('Vehicle conflict resolution requires an account ID.');
  if (!operationId.trim() || !newOperationId.trim()) {
    throw new Error('Vehicle conflict resolution requires old and new operation IDs.');
  }
  if (operationId === newOperationId) {
    throw new Error('Rebase must create a new operation ID.');
  }
  if (!newPayload || typeof newPayload !== 'object' || Array.isArray(newPayload)) {
    throw new Error('Vehicle rebase requires a user-confirmed object payload.');
  }
  if (!Number.isSafeInteger(newBaseRevision) || newBaseRevision < 1) {
    throw new Error('Vehicle rebase requires a valid authoritative base revision.');
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle conflict resolution requires a valid timestamp.');
  }
  assertCurrentSession(expectedSessionGeneration);

  return db.transaction('rw', syncOutboxTable, async () => {
    assertCurrentSession(expectedSessionGeneration);
    const previous = await syncOutboxTable.where('operationId').equals(operationId).first();
    assertCurrentSession(expectedSessionGeneration);

    if (!previous) throw new Error('Vehicle conflict operation does not exist.');
    if (previous.userId !== userId) {
      throw new Error('Vehicle conflict operation belongs to another account.');
    }
    if (previous.entityType !== 'vehicle' || previous.operationType !== 'update') {
      throw new Error('Only blocked Vehicle update operations can be rebased.');
    }

    if (previous.status === 'superseded' && previous.supersededByOperationId) {
      const existingReplacement = await syncOutboxTable
        .where('operationId')
        .equals(previous.supersededByOperationId)
        .first();
      assertCurrentSession(expectedSessionGeneration);
      if (
        existingReplacement &&
        existingReplacement.userId === userId &&
        existingReplacement.entityType === 'vehicle' &&
        existingReplacement.localId === previous.localId &&
        existingReplacement.remoteId === previous.remoteId
      ) {
        if (
          existingReplacement.baseRevision !== newBaseRevision ||
          JSON.stringify(existingReplacement.payload) !== JSON.stringify(newPayload)
        ) {
          throw new Error('Vehicle rebase operation ID was already used with a different intent.');
        }
        return {
          status: 'already-rebased',
          previousOperation: previous,
          operation: existingReplacement,
        };
      }
      throw new Error('Previously rebased Vehicle operation is missing or inconsistent.');
    }

    if (previous.status !== 'blocked') {
      throw new Error('Only a blocked Vehicle operation can be rebased.');
    }
    if (previous.claimToken || previous.leaseExpiresAt || previous.claimedAt) {
      throw new Error('Blocked Vehicle operation still has active claim metadata.');
    }
    if (!Number.isSafeInteger(previous.baseRevision) || previous.baseRevision === undefined) {
      throw new Error('Blocked Vehicle operation has no valid base revision.');
    }
    if (newBaseRevision <= previous.baseRevision) {
      throw new Error('Rebase base revision must be newer than the blocked operation revision.');
    }

    const existingReplacement = await syncOutboxTable
      .where('operationId')
      .equals(newOperationId)
      .first();
    if (existingReplacement) {
      throw new Error('New Vehicle rebase operation ID already exists.');
    }

    const accountOperations = await syncOutboxTable
      .where('userId')
      .equals(userId)
      .toArray();
    assertCurrentSession(expectedSessionGeneration);
    const byId = new Map(accountOperations.map((entry) => [entry.operationId, entry]));

    // Explicit prerequisites must already be acknowledged. A superseded
    // dependency is not equivalent to successful delivery.
    for (const dependencyId of previous.dependsOnOperationIds ?? []) {
      const dependency = byId.get(dependencyId);
      if (!dependency || dependency.status !== 'acknowledged') {
        throw new Error(`Cannot rebase Vehicle operation before dependency is acknowledged: ${dependencyId}.`);
      }
    }

    // As with Discard, do not strand existing descendants behind a terminal
    // operation. They must be resolved before replacing this intent.
    const descendants = new Set<string>();
    let frontier = [operationId];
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
    const unresolvedDescendants = Array.from(descendants)
      .map((id) => byId.get(id))
      .filter((entry): entry is SyncOutboxEntry =>
        Boolean(entry && entry.status !== 'acknowledged' && entry.status !== 'superseded'),
      );
    if (unresolvedDescendants.length > 0) {
      throw new Error(
        `Cannot rebase Vehicle operation while dependent work remains unresolved: ${unresolvedDescendants.map((entry) => entry.operationId).join(', ')}.`,
      );
    }

    const replacement: SyncOutboxEntry = {
      operationId: newOperationId,
      userId,
      entityType: 'vehicle',
      localId: previous.localId,
      remoteId: previous.remoteId,
      operationType: 'update',
      payload: newPayload,
      baseRevision: newBaseRevision,
      dependsOnOperationIds: [...(previous.dependsOnOperationIds ?? [])],
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    };

    assertCurrentSession(expectedSessionGeneration);
    await syncOutboxTable.add(replacement);
    assertCurrentSession(expectedSessionGeneration);
    await syncOutboxTable.update(previous.sequence!, {
      status: 'superseded',
      supersededByOperationId: newOperationId,
      resolution: 'rebase',
      resolvedAt: new Date(now.getTime()),
      nextAttemptAt: undefined,
      claimToken: undefined,
      claimedAt: undefined,
      leaseExpiresAt: undefined,
    });
    assertCurrentSession(expectedSessionGeneration);

    return {
      status: 'rebased',
      previousOperation: {
        ...previous,
        status: 'superseded',
        supersededByOperationId: newOperationId,
        resolution: 'rebase',
        resolvedAt: new Date(now.getTime()),
        nextAttemptAt: undefined,
        claimToken: undefined,
        claimedAt: undefined,
        leaseExpiresAt: undefined,
      },
      operation: replacement,
    };
  });
}
