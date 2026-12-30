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
