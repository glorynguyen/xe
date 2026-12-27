import { auth, db } from './firebase';
import {
  deliverVehicleMutation,
  type VehicleOutboxOperation,
} from './vehicleOutboxAdapter';
import {
  deliverVehicleDelete,
  type VehicleDeleteOutboxOperation,
} from './vehicleDeleteOutboxAdapter';
import {
  deliverInspectionMutation,
  type InspectionOutboxOperation,
} from './inspectionOutboxAdapter';
import {
  deliverMaintenanceRecordMutation,
  type MaintenanceRecordOutboxOperation,
} from './maintenanceRecordOutboxAdapter';
import {
  deliverReminderTypeMutation,
  type ReminderTypeOutboxOperation,
} from './reminderTypeOutboxAdapter';
import {
  deliverVehicleDocumentMutation,
  type VehicleDocumentOutboxOperation,
} from './vehicleDocumentOutboxAdapter';
import {
  blockPendingOutboxOperation,
  claimOutboxOperation,
  finishOutboxClaim,
  renewOutboxClaim,
} from './outboxLease';
import { syncOutboxTable, type SyncOutboxEntry } from './localDb';

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 50;
const LEASE_DURATION_MS = 2 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = Math.floor(LEASE_DURATION_MS / 3);
const MAX_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;

export interface SyncOutboxWorkerResult {
  considered: number;
  claimed: number;
  completed: number;
  retried: number;
  blocked: number;
  skipped: number;
  stale: number;
}

/**
 * Runs one bounded, account-scoped outbox batch.
 *
 * This is deliberately dormant: no startup, reconnect, timer, service-worker,
 * or UI call site invokes it. Online Firestore CRUD paths still bypass the
 * outbox, so this runner must not be activated until that coverage is complete.
 */
export async function processSyncOutbox(
  userId: string,
  limit = DEFAULT_BATCH_SIZE,
  now = new Date(),
): Promise<SyncOutboxWorkerResult> {
  assertCurrentOwner(userId);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    throw new Error(`Outbox batch size must be between 1 and ${MAX_BATCH_SIZE}.`);
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('A valid outbox worker timestamp is required.');
  }

  const accountEntries = await syncOutboxTable.where('userId').equals(userId).toArray();
  const candidates = accountEntries
    .filter((entry) => {
      if (entry.status === 'pending') {
        return !entry.nextAttemptAt || entry.nextAttemptAt.getTime() <= now.getTime();
      }
      return entry.status === 'inFlight' &&
        entry.leaseExpiresAt instanceof Date &&
        entry.leaseExpiresAt.getTime() <= now.getTime();
    })
    .sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));

  const result: SyncOutboxWorkerResult = {
    considered: 0,
    claimed: 0,
    completed: 0,
    retried: 0,
    blocked: 0,
    skipped: 0,
    stale: 0,
  };

  // Waiting/skipped rows do not consume the delivery budget. Continue scanning
  // so a blocked dependency chain at the front cannot starve independent work.
  for (const candidate of candidates) {
    if (result.claimed >= limit) break;
    result.considered += 1;
    if (!isCurrentOwner(userId)) {
      result.stale += 1;
      break;
    }
    if (typeof candidate.sequence !== 'number') {
      result.blocked += 1;
      continue;
    }

    // A batch may run longer than one lease duration. Capture a fresh timestamp
    // for every claim so later operations never start with an already-expired lease.
    const claimNow = new Date(Math.max(now.getTime(), Date.now()));

    if (candidate.status === 'pending') {
      const blockedReason = await blockPendingOutboxOperation({
        userId,
        sequence: candidate.sequence,
        now: claimNow,
      });
      if (blockedReason) {
        result.blocked += 1;
        continue;
      }
    }

    const claimToken = crypto.randomUUID();
    const claim = await claimOutboxOperation({
      userId,
      sequence: candidate.sequence,
      claimToken,
      now: claimNow,
      leaseDurationMs: LEASE_DURATION_MS,
    });
    if (!claim) {
      result.skipped += 1;
      continue;
    }
    result.claimed += 1;

    const claimedEntry = await syncOutboxTable.get(claim.sequence);
    if (
      !claimedEntry ||
      claimedEntry.userId !== userId ||
      claimedEntry.status !== 'inFlight' ||
      claimedEntry.claimToken !== claim.claimToken
    ) {
      result.stale += 1;
      continue;
    }
    if (!isCurrentOwner(userId)) {
      result.stale += 1;
      break;
    }

    let leaseUncertain = false;
    let heartbeatPromise: Promise<void> | null = null;
    const heartbeat = setInterval(() => {
      if (heartbeatPromise || leaseUncertain) return;
      if (!isCurrentOwner(userId)) {
        leaseUncertain = true;
        return;
      }
      heartbeatPromise = renewOutboxClaim({
        userId,
        sequence: claim.sequence,
        claimToken: claim.claimToken,
        leaseDurationMs: LEASE_DURATION_MS,
      }).then((renewed) => {
        if (!renewed) leaseUncertain = true;
      }).catch(() => {
        leaseUncertain = true;
      }).finally(() => {
        heartbeatPromise = null;
      });
    }, HEARTBEAT_INTERVAL_MS);

    try {
      const acknowledgement = await deliver(claimedEntry);
      clearInterval(heartbeat);
      if (heartbeatPromise) await heartbeatPromise;
      if (!isCurrentOwner(userId) || leaseUncertain) {
        result.stale += 1;
        continue;
      }

      const acknowledged = await finishOutboxClaim({
        userId,
        sequence: claim.sequence,
        claimToken: claim.claimToken,
        status: 'acknowledged',
        updates: {
          acknowledgedAt: new Date(),
          ...(typeof acknowledgement.revision === 'number'
            ? { acknowledgedRevision: acknowledgement.revision }
            : {}),
          lastError: undefined,
          blockedReason: undefined,
          nextAttemptAt: undefined,
        },
      });
      if (acknowledged) result.completed += 1;
      else result.stale += 1;
    } catch (error) {
      clearInterval(heartbeat);
      if (heartbeatPromise) await heartbeatPromise;
      if (!isCurrentOwner(userId) || leaseUncertain) {
        result.stale += 1;
        continue;
      }

      const failure = classifyFailure(error);
      const attemptCount = claimedEntry.attemptCount;
      const message = errorMessage(error);
      const updates = failure.status === 'pending'
        ? {
            nextAttemptAt: new Date(Date.now() + retryDelay(attemptCount)),
            lastError: message,
            blockedReason: undefined,
          }
        : {
            lastError: message,
            blockedReason: message,
            nextAttemptAt: undefined,
          };
      const finished = await finishOutboxClaim({
        userId,
        sequence: claim.sequence,
        claimToken: claim.claimToken,
        status: failure.status,
        updates,
      });
      if (!finished) {
        result.stale += 1;
      } else if (failure.status === 'pending') {
        result.retried += 1;
      } else {
        result.blocked += 1;
      }
    }
  }

  return result;
}

function assertCurrentOwner(userId: string): void {
  if (!userId || auth.currentUser?.uid !== userId) {
    throw new Error('Outbox worker requires the matching authenticated account.');
  }
}

function isCurrentOwner(userId: string): boolean {
  return auth.currentUser?.uid === userId;
}

class UnsupportedOutboxOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedOutboxOperationError';
  }
}

async function deliver(entry: SyncOutboxEntry): Promise<{ revision?: number }> {
  switch (entry.entityType) {
    case 'vehicle':
      if (entry.operationType === 'delete') {
        return deliverVehicleDelete(db, entry as VehicleDeleteOutboxOperation);
      }
      if (entry.operationType === 'create' || entry.operationType === 'update') {
        return deliverVehicleMutation(db, entry as VehicleOutboxOperation);
      }
      break;
    case 'maintenanceRecord':
      return deliverMaintenanceRecordMutation(db, entry as MaintenanceRecordOutboxOperation);
    case 'reminderType':
      await deliverReminderTypeMutation(db, entry as ReminderTypeOutboxOperation);
      return {};
    case 'inspectionChecklistState':
    case 'inspectionLog':
      await deliverInspectionMutation(db, entry as InspectionOutboxOperation);
      return {};
    case 'vehicleDocument':
      await deliverVehicleDocumentMutation(db, entry as VehicleDocumentOutboxOperation);
      return {};
  }
  throw new UnsupportedOutboxOperationError(
    `Unsupported outbox operation: ${entry.entityType}/${entry.operationType}.`,
  );
}

function classifyFailure(error: unknown): { status: 'pending' | 'blocked' } {
  const candidate = error as { kind?: unknown; code?: unknown; name?: unknown } | null;
  if (candidate?.kind === 'retryable') return { status: 'pending' };
  if (candidate?.kind === 'permanent' || candidate?.kind === 'conflict') {
    return { status: 'blocked' };
  }
  const name = typeof candidate?.name === 'string' ? candidate.name : '';
  if (name.includes('Conflict') || name.includes('OutboxOperationError')) {
    return { status: 'blocked' };
  }
  const code = typeof candidate?.code === 'string' ? candidate.code : '';
  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('resource-exhausted') ||
    code.includes('aborted') ||
    code.includes('network') ||
    code.includes('internal')
  ) {
    return { status: 'pending' };
  }
  if (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    code.includes('invalid-argument') ||
    code.includes('failed-precondition') ||
    code.includes('not-found') ||
    code.includes('already-exists') ||
    code.includes('out-of-range')
  ) {
    return { status: 'blocked' };
  }
  // Unknown failures are retried rather than discarding the user's durable intent.
  return { status: 'pending' };
}

function retryDelay(attemptCount: number): number {
  const exponent = Math.max(0, Math.min(20, attemptCount - 1));
  return Math.min(1000 * 2 ** exponent, MAX_RETRY_DELAY_MS);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500) || 'Unknown outbox delivery failure';
}
