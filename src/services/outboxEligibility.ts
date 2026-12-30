import type { SyncOutboxEntry } from './localDb';

export type OutboxEligibility =
  | { status: 'eligible' }
  | { status: 'waiting'; reason: string }
  | { status: 'blocked'; reason: string }
  | { status: 'not-due'; reason: string }
  | { status: 'not-pending'; reason: string };

/**
 * Evaluates one operation against account-scoped history and the exact
 * dependency rows resolved by operationId. Missing/foreign dependencies fail
 * closed; unresolved dependencies and earlier same-entity work preserve order.
 */
export function evaluateOutboxEligibility(
  entry: SyncOutboxEntry,
  accountEntries: SyncOutboxEntry[],
  dependencyEntries: Array<SyncOutboxEntry | undefined>,
  now: Date,
): OutboxEligibility {
  if (entry.status !== 'pending') {
    return { status: 'not-pending', reason: `Operation status is ${entry.status}` };
  }
  if (entry.nextAttemptAt && entry.nextAttemptAt.getTime() > now.getTime()) {
    return { status: 'not-due', reason: 'Retry time has not arrived' };
  }

  const dependencyById = new Map(
    dependencyEntries.filter((item): item is SyncOutboxEntry => Boolean(item))
      .map((item) => [item.operationId, item]),
  );

  for (const operationId of entry.dependsOnOperationIds ?? []) {
    if (operationId === entry.operationId) {
      return { status: 'blocked', reason: 'Operation depends on itself' };
    }
    const dependency = dependencyById.get(operationId);
    if (!dependency) {
      return { status: 'blocked', reason: `Missing dependency: ${operationId}` };
    }
    if (dependency.userId !== entry.userId) {
      return { status: 'blocked', reason: `Foreign-account dependency: ${operationId}` };
    }
    if (dependency.status === 'blocked') {
      return { status: 'blocked', reason: `Dependency is blocked: ${operationId}` };
    }
    if (dependency.status !== 'acknowledged') {
      return { status: 'waiting', reason: `Dependency is not acknowledged: ${operationId}` };
    }
  }

  const earlier = accountEntries.find((candidate) =>
    candidate.userId === entry.userId &&
    candidate.entityType === entry.entityType &&
    candidate.localId === entry.localId &&
    typeof candidate.sequence === 'number' &&
    typeof entry.sequence === 'number' &&
    candidate.sequence < entry.sequence &&
    candidate.status !== 'acknowledged' &&
    candidate.status !== 'superseded',
  );

  if (earlier) {
    if (earlier.status === 'blocked') {
      return { status: 'blocked', reason: `Earlier entity operation is blocked: ${earlier.operationId}` };
    }
    return { status: 'waiting', reason: `Earlier entity operation is unresolved: ${earlier.operationId}` };
  }

  return { status: 'eligible' };
}
