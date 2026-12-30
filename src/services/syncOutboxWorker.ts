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
  deliverFuelRecordMutation,
  type FuelRecordOutboxOperation,
} from './fuelRecordOutboxAdapter';
import {
  deliverPartMutation,
  type PartOutboxOperation,
} from './partOutboxAdapter';
import {
  deliverOilChangeMutation,
  type OilChangeOutboxOperation,
} from './oilChangeOutboxAdapter';
import {
  blockPendingOutboxOperation,
  claimOutboxOperation,
  finishOutboxClaim,
  renewOutboxClaim,
} from './outboxLease';
import { syncOutboxTable, type SyncEntityType, type SyncOutboxEntry } from './localDb';
import { getAuthSessionGeneration } from './authSession';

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
  ambiguous: number;
}

/**
 * Runs one bounded, account-scoped outbox batch.
 *
 * Callers may restrict a batch to an allowlist. The Vehicle-only wrapper below
 * remains available for targeted recovery; account replay dispatches only the
 * explicitly enabled adapters listed by processAccountSyncOutbox.
 */
export function processSyncOutbox(
  userId: string,
  limit = DEFAULT_BATCH_SIZE,
  now = new Date(),
  allowedEntityTypes?: readonly SyncEntityType[],
  expectedSessionGeneration?: number,
): Promise<SyncOutboxWorkerResult> {
  return processSyncOutboxInternal(userId, limit, now, allowedEntityTypes, deliver, expectedSessionGeneration);
}

/**
 * @internal Deterministic delivery seam for integration fault-injection tests.
 * Production callers should use processSyncOutbox/processAccountSyncOutbox.
 */
export function processSyncOutboxWithDeliveryForTesting(
  userId: string,
  limit: number,
  now: Date,
  delivery: (entry: SyncOutboxEntry) => Promise<{ revision?: number }>,
  allowedEntityTypes?: readonly SyncEntityType[],
  expectedSessionGeneration?: number,
): Promise<SyncOutboxWorkerResult> {
  return processSyncOutboxInternal(userId, limit, now, allowedEntityTypes, delivery, expectedSessionGeneration);
}

async function processSyncOutboxInternal(
  userId: string,
  limit: number,
  now: Date,
  allowedEntityTypes: readonly SyncEntityType[] | undefined,
  delivery: (entry: SyncOutboxEntry) => Promise<{ revision?: number }>,
  expectedSessionGeneration?: number,
): Promise<SyncOutboxWorkerResult> {
  assertCurrentOwner(userId);
  const sessionGeneration = expectedSessionGeneration ?? getAuthSessionGeneration();
  const isSessionCurrent = () => getAuthSessionGeneration() === sessionGeneration;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    throw new Error(`Outbox batch size must be between 1 and ${MAX_BATCH_SIZE}.`);
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('A valid outbox worker timestamp is required.');
  }

  const result: SyncOutboxWorkerResult = {
    considered: 0,
    claimed: 0,
    completed: 0,
    retried: 0,
    blocked: 0,
    skipped: 0,
    stale: 0,
    ambiguous: 0,
  };
  if (!isSessionCurrent()) {
    result.stale = 1;
    return result;
  }

  const [pendingEntries, inFlightEntries] = await Promise.all([
    syncOutboxTable.where('[userId+status]').equals([userId, 'pending']).toArray(),
    syncOutboxTable.where('[userId+status]').equals([userId, 'inFlight']).toArray(),
  ]);

  // An active or legacy lease owns the account's single-flight slot. Avoid
  // touching pending rows while another tab may still be delivering remotely.
  const hasActiveOrLegacyLease = inFlightEntries.some((entry) => {
    if (!(entry.leaseExpiresAt instanceof Date)) return true;
    const expiry = entry.leaseExpiresAt.getTime();
    return !Number.isFinite(expiry) || expiry > now.getTime();
  });
  if (hasActiveOrLegacyLease) {
    result.skipped = 1;
    return result;
  }

  const isAllowed = (entry: SyncOutboxEntry) =>
    !allowedEntityTypes || allowedEntityTypes.includes(entry.entityType);
  const duePending = pendingEntries.filter((entry) => {
    if (!isAllowed(entry)) return false;
    if (entry.nextAttemptAt === undefined || entry.nextAttemptAt === null) return true;
    if (!(entry.nextAttemptAt instanceof Date) || !Number.isFinite(entry.nextAttemptAt.getTime())) return true;
    return entry.nextAttemptAt.getTime() <= now.getTime();
  });
  const expiredInFlight = inFlightEntries.filter((entry) =>
    isAllowed(entry) && entry.leaseExpiresAt instanceof Date && Number.isFinite(entry.leaseExpiresAt.getTime()) &&
    entry.leaseExpiresAt.getTime() <= now.getTime()
  );
  // Recover expired claims before starting new pending work. The account
  // lease is single-flight, so pending candidates cannot claim while an older
  // inFlight operation still owns the recovery slot.
  const candidates = [
    ...expiredInFlight.sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0)),
    ...duePending.sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0)),
  ];

  // Waiting/skipped rows do not consume the delivery budget. Continue scanning
  // so a blocked dependency chain at the front cannot starve independent work.
  for (const candidate of candidates) {
    if (result.claimed >= limit) break;
    result.considered += 1;
    if (!isCurrentOwner(userId) || !isSessionCurrent()) {
      result.stale += 1;
      break;
    }
    if (typeof candidate.sequence !== 'number') {
      result.blocked += 1;
      continue;
    }

    if (candidate.status === 'pending') {
      const blockedReason = await blockPendingOutboxOperation({
        userId,
        sequence: candidate.sequence,
        isSessionCurrent,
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
      leaseDurationMs: LEASE_DURATION_MS,
      allowedEntityTypes,
      isSessionCurrent,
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
      break;
    }
    if (!isCurrentOwner(userId) || !isSessionCurrent()) {
      result.stale += 1;
      break;
    }

    let leaseUncertain = false;
    let heartbeatPromise: Promise<void> | null = null;
    const heartbeat = setInterval(() => {
      if (heartbeatPromise || leaseUncertain) return;
      if (!isCurrentOwner(userId) || !isSessionCurrent()) {
        leaseUncertain = true;
        return;
      }
      heartbeatPromise = renewOutboxClaim({
        userId,
        sequence: claim.sequence,
        claimToken: claim.claimToken,
        leaseDurationMs: LEASE_DURATION_MS,
        isSessionCurrent,
      }).then((renewed) => {
        if (!renewed) leaseUncertain = true;
      }).catch(() => {
        leaseUncertain = true;
      }).finally(() => {
        heartbeatPromise = null;
      });
    }, HEARTBEAT_INTERVAL_MS);

    try {
      const acknowledgement = await delivery(claimedEntry);
      clearInterval(heartbeat);
      if (heartbeatPromise) await heartbeatPromise;
      if (!isCurrentOwner(userId) || !isSessionCurrent() || leaseUncertain) {
        result.stale += 1;
        break;
      }

      let acknowledged: boolean;
      try {
        acknowledged = await finishOutboxClaim({
          userId,
          sequence: claim.sequence,
          claimToken: claim.claimToken,
          isSessionCurrent,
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
      } catch {
        // The remote adapter already confirmed the write. If local ACK
        // persistence fails, the remote outcome is no longer ambiguous but the
        // durable outbox state is unresolved. Keep the inFlight lease intact:
        // after expiry, replay the same immutable operationId/payload and let
        // the remote adapter return its idempotent receipt. Do not route this
        // local storage failure through delivery-error classification.
        result.ambiguous += 1;
        break;
      }
      if (acknowledged) result.completed += 1;
      else {
        result.stale += 1;
        break;
      }
    } catch (error) {
      clearInterval(heartbeat);
      if (heartbeatPromise) await heartbeatPromise;
      if (!isCurrentOwner(userId) || !isSessionCurrent() || leaseUncertain) {
        result.stale += 1;
        break;
      }

      const failure = classifyFailure(error);
      const attemptCount = claimedEntry.attemptCount;
      const message = errorMessage(error);
      if (failure.status === 'ambiguous') {
        // Remote outcome is unknown: retain inFlight and let the lease expire.
        // A later reclaim retries the same operationId/remoteId idempotently.
        result.ambiguous += 1;
        break;
      }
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
        isSessionCurrent,
        status: failure.status,
        updates,
      });
      if (!finished) {
        result.stale += 1;
        break;
      } else if (failure.status === 'pending') {
        result.retried += 1;
      } else {
        result.blocked += 1;
      }
    } finally {
      clearInterval(heartbeat);
      if (heartbeatPromise) await heartbeatPromise;
    }
  }

  return result;
}

/**
 * Replays the currently enabled account data slice. ReminderType is included
 * because Maintenance Record operations may depend on a pending custom type.
 * Inspection, Vehicle Documents, and Fuel Records are enabled because their
 * IndexedDB providers journal mutations atomically and their Firestore adapters
 * are covered by owner/dependency validation. Legacy Oil Changes remain a separate
 * collection and use the same revisioned outbox contract; they are not converted
 * into Maintenance Records.
 */
export function processAccountSyncOutbox(
  userId: string,
  limit = DEFAULT_BATCH_SIZE,
  now = new Date(),
  expectedSessionGeneration?: number,
): Promise<SyncOutboxWorkerResult> {
  return processSyncOutbox(userId, limit, now, [
    'vehicle',
    'reminderType',
    'maintenanceRecord',
    'inspectionChecklistState',
    'inspectionLog',
    'vehicleDocument',
    'fuelRecord',
    'part',
    'oilChange',
  ], expectedSessionGeneration);
}

/** Replays only Vehicle operations; non-Vehicle work is never dispatched. */
export function processVehicleSyncOutbox(
  userId: string,
  limit = DEFAULT_BATCH_SIZE,
  now = new Date(),
): Promise<SyncOutboxWorkerResult> {
  return processSyncOutbox(userId, limit, now, ['vehicle']);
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
      return deliverVehicleDocumentMutation(db, entry as VehicleDocumentOutboxOperation);
    case 'fuelRecord':
      return deliverFuelRecordMutation(db, entry as FuelRecordOutboxOperation);
    case 'part':
      return deliverPartMutation(db, entry as PartOutboxOperation);
    case 'oilChange':
      return deliverOilChangeMutation(db, entry as OilChangeOutboxOperation);
  }
  throw new UnsupportedOutboxOperationError(
    `Unsupported outbox operation: ${entry.entityType}/${entry.operationType}.`,
  );
}

function classifyFailure(error: unknown): { status: 'pending' | 'blocked' | 'ambiguous' } {
  const candidate = error as { kind?: unknown; code?: unknown; name?: unknown } | null;
  if (candidate?.kind === 'ambiguous') return { status: 'ambiguous' };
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
  if (
    code.includes('unavailable') || code.includes('deadline-exceeded') ||
    code.includes('resource-exhausted') || code.includes('aborted') ||
    code.includes('network') || code.includes('internal')
  ) return { status: 'ambiguous' };
  // Unknown/programming errors are not safe to retry indefinitely.
  return { status: 'blocked' };
}

function retryDelay(attemptCount: number): number {
  const exponent = Math.max(0, Math.min(20, attemptCount - 1));
  const capped = Math.min(1000 * 2 ** exponent, MAX_RETRY_DELAY_MS);
  return Math.min(Math.round(capped * (0.5 + Math.random())), MAX_RETRY_DELAY_MS);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500) || 'Unknown outbox delivery failure';
}
