import db, { syncOutboxTable, syncIdentityMapTable, vehiclesTable, partsTable, oilChangesTable, type SyncEntityType, type SyncOutboxEntry } from './localDb';
import { evaluateOutboxEligibility } from './outboxEligibility';

export interface OutboxClaimOptions {
  userId: string;
  sequence: number;
  claimToken: string;
  now?: Date;
  leaseDurationMs: number;
  /** Entity adapters this worker is permitted to execute. Omit for an unscoped worker. */
  allowedEntityTypes?: readonly SyncEntityType[];
  isSessionCurrent?: () => boolean;
}

export interface OutboxClaim {
  sequence: number;
  operationId: string;
  userId: string;
  claimToken: string;
  claimedAt: Date;
  leaseExpiresAt: Date;
}

const isDue = (entry: SyncOutboxEntry, now: Date): boolean =>
  !entry.nextAttemptAt || entry.nextAttemptAt.getTime() <= now.getTime();

/**
 * Atomically claims one operation while holding the account's single-flight
 * lease. Only one delivery may be inFlight for an account at a time, including
 * across tabs. An expired lease must be reclaimed before newer work can start.
 *
 * Legacy inFlight rows without lease metadata deliberately block the account:
 * there is no safe automatic way to distinguish a crashed legacy worker from
 * work whose remote outcome is still ambiguous.
 */
export async function claimOutboxOperation({
  userId,
  sequence,
  claimToken,
  now,
  leaseDurationMs,
  allowedEntityTypes,
  isSessionCurrent,
}: OutboxClaimOptions): Promise<OutboxClaim | null> {
  if (!userId.trim()) throw new Error('An authenticated user ID is required');
  if (!claimToken.trim()) throw new Error('A claim token is required');
  if (!Number.isSafeInteger(sequence) || sequence <= 0) {
    throw new Error('A valid outbox sequence is required');
  }
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error('Lease duration must be a positive finite number');
  }
  if (now && !Number.isFinite(now.getTime())) throw new Error('A valid claim timestamp is required');

  return db.transaction('rw', syncOutboxTable, async () => {
    if (isSessionCurrent && !isSessionCurrent()) return null;
    const entry = await syncOutboxTable.get(sequence);
    if (!entry || entry.userId !== userId) return null;

    const inFlightEntries = await syncOutboxTable
      .where('[userId+status]')
      .equals([userId, 'inFlight'])
      .toArray();
    // An explicit timestamp is an injected deterministic clock. Otherwise sample
    // wall time after the transaction's reads so transaction lock wait is included.
    const transactionNow = new Date(now?.getTime() ?? Date.now());
    if (isSessionCurrent && !isSessionCurrent()) return null;
    // The compound account/status index includes legacy inFlight rows even when
    // optional lease metadata is missing, preserving fail-closed recovery.
    const activeOrLegacyLease = inFlightEntries.some((candidate) => {
      if (!(candidate.leaseExpiresAt instanceof Date)) return true;
      const expiry = candidate.leaseExpiresAt.getTime();
      // Invalid lease metadata is ambiguous; fail closed and block this account.
      return !Number.isFinite(expiry) || expiry > transactionNow.getTime();
    });
    if (activeOrLegacyLease) return null;

    // Older versions could leave more than one leased operation inFlight.
    // Recover those one at a time in sequence order before starting new work.
    const expiredLeases = inFlightEntries
      .filter(
        (candidate) =>
          candidate.leaseExpiresAt instanceof Date &&
          Number.isFinite(candidate.leaseExpiresAt.getTime()) &&
          candidate.leaseExpiresAt.getTime() <= transactionNow.getTime(),
      )
      .sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
    // A worker may be restricted to one entity adapter (for example Vehicle).
    // It must not execute an expired lease owned by another entity, but that
    // lease must not permanently monopolize the account's single-flight slot.
    // Requeue out-of-scope expired work with its stable operationId intact;
    // its owning worker can later retry it idempotently. Explicit dependencies
    // still prevent dependent operations from passing it.
    const expiredOutOfScope = allowedEntityTypes
      ? expiredLeases.filter((candidate) => !allowedEntityTypes.includes(candidate.entityType))
      : [];
    for (const candidate of expiredOutOfScope) {
      if (isSessionCurrent && !isSessionCurrent()) return null;
      if (typeof candidate.sequence === 'number') {
        await syncOutboxTable.update(candidate.sequence, {
          status: 'pending',
          claimToken: undefined,
          claimedAt: undefined,
          leaseExpiresAt: undefined,
        });
        if (isSessionCurrent && !isSessionCurrent()) throw new Error('Outbox claim was fenced by an auth session change.');
      }
    }
    const releasedSequences = new Set(expiredOutOfScope.map((candidate) => candidate.sequence));
    const remainingExpired = expiredLeases.filter(
      (candidate) => !releasedSequences.has(candidate.sequence),
    );
    if (remainingExpired.length > 0 && remainingExpired[0].sequence !== sequence) return null;

    const pendingAndDue = entry.status === 'pending' && isDue(entry, transactionNow);
    const expiredLease =
      entry.status === 'inFlight' &&
      entry.leaseExpiresAt instanceof Date &&
      entry.leaseExpiresAt.getTime() <= transactionNow.getTime();

    if (!pendingAndDue && !expiredLease) return null;

    if (pendingAndDue) {
      const relatedEntityEntries = await syncOutboxTable
        .where('userId')
        .equals(userId)
        .filter((candidate) =>
          candidate.entityType === entry.entityType &&
          candidate.localId === entry.localId &&
          typeof candidate.sequence === 'number' &&
          candidate.sequence < sequence,
        )
        .toArray();
      const dependencyEntries = await Promise.all(
        (entry.dependsOnOperationIds ?? []).map((operationId) =>
          syncOutboxTable.where('operationId').equals(operationId).first(),
        ),
      );
      const eligibility = evaluateOutboxEligibility(
        entry,
        relatedEntityEntries,
        dependencyEntries,
        transactionNow,
      );
      if (eligibility.status !== 'eligible') return null;
    }

    const claimedAt = new Date(transactionNow.getTime());
    const expiry = transactionNow.getTime() + leaseDurationMs;
    if (!Number.isFinite(expiry) || !Number.isFinite(new Date(expiry).getTime())) {
      throw new Error('Calculated lease expiry is outside the supported date range');
    }
    const leaseExpiresAt = new Date(expiry);
    if (isSessionCurrent && !isSessionCurrent()) return null;
    const updated = await syncOutboxTable.update(sequence, {
      status: 'inFlight',
      claimToken,
      claimedAt,
      leaseExpiresAt,
      lastAttemptAt: claimedAt,
      attemptCount: entry.attemptCount + 1,
    });

    if (updated !== 1) return null;
    if (isSessionCurrent && !isSessionCurrent()) throw new Error('Outbox claim was fenced by an auth session change.');

    return {
      sequence,
      operationId: entry.operationId,
      userId,
      claimToken,
      claimedAt,
      leaseExpiresAt,
    };
  });
}

export type OutboxClaimResultStatus = Exclude<SyncOutboxEntry['status'], 'inFlight'>;

export interface FinishOutboxClaimOptions {
  userId: string;
  sequence: number;
  claimToken: string;
  now?: Date;
  /** Reject completion when the AuthContext session that started delivery is no longer current. */
  isSessionCurrent?: () => boolean;
  status: OutboxClaimResultStatus;
  updates?: Partial<
    Pick<
      SyncOutboxEntry,
      | 'attemptCount'
      | 'nextAttemptAt'
      | 'lastAttemptAt'
      | 'acknowledgedAt'
      | 'acknowledgedRevision'
      | 'lastError'
      | 'blockedReason'
    >
  >;
}

/**
 * Applies a delivery result only while the caller still owns the fencing token.
 * A worker whose lease was reclaimed cannot acknowledge or release newer work.
 */
export async function finishOutboxClaim({
  userId,
  sequence,
  claimToken,
  now,
  isSessionCurrent,
  status,
  updates = {},
}: FinishOutboxClaimOptions): Promise<boolean> {
  if (!userId.trim()) throw new Error('An authenticated user ID is required');
  if (!claimToken.trim()) throw new Error('A claim token is required');
  if (now && !Number.isFinite(now.getTime())) throw new Error('A valid finish timestamp is required');

  return db.transaction('rw', [syncOutboxTable, vehiclesTable, syncIdentityMapTable, partsTable, oilChangesTable], async () => {
    const entry = await syncOutboxTable.get(sequence);
    // Check wall time after the transaction's row read, not before it waited.
    const transactionNow = new Date(now?.getTime() ?? Date.now());
    if (
      !entry ||
      entry.userId !== userId ||
      entry.status !== 'inFlight' ||
      entry.claimToken !== claimToken ||
      !(entry.leaseExpiresAt instanceof Date) ||
      !Number.isFinite(entry.leaseExpiresAt.getTime()) ||
      entry.leaseExpiresAt.getTime() <= transactionNow.getTime() ||
      (isSessionCurrent && !isSessionCurrent())
    ) {
      return false;
    }

    await syncOutboxTable.update(sequence, {
      ...updates,
      status,
      claimToken: undefined,
      claimedAt: undefined,
      leaseExpiresAt: undefined,
    });

    // The next local update must use the server-acknowledged revision, even if
    // Firestore's snapshot arrived while this operation was still inFlight and
    // was therefore correctly ignored by the materializer.
    if (status === 'acknowledged' && entry.entityType === 'vehicle' &&
      typeof updates.acknowledgedRevision === 'number') {
      const identity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([userId, 'vehicle', entry.localId])
        .first();
      if (identity?.id !== undefined) {
        await syncIdentityMapTable.update(identity.id, {
          remoteRevision: Math.max(identity.remoteRevision ?? 0, updates.acknowledgedRevision),
          remoteDeleted: entry.operationType === 'delete',
          updatedAt: new Date(transactionNow.getTime()),
        });
      }

      const localId = Number(entry.localId);
      if (Number.isSafeInteger(localId) && localId > 0) {
        const vehicle = await vehiclesTable.get(localId);
        if (vehicle && (vehicle.userId ?? 'local') === userId) {
          await vehiclesTable.update(localId, {
            syncRevision: Math.max(vehicle.syncRevision ?? 0, updates.acknowledgedRevision),
          });
        }
      }
    }

    // Snapshot listeners may observe a Firestore write before this worker ACKs it.
    // They correctly skip the still-pending local intent, so persist the acknowledged
    // cloud revision/tombstone here; otherwise a later stale snapshot could resurrect
    // a deleted child or overwrite a newer revision.
    if (
      status === 'acknowledged' &&
      ['maintenanceRecord', 'fuelRecord', 'part', 'oilChange', 'vehicleDocument'].includes(entry.entityType)
    ) {
      const identity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([userId, entry.entityType, entry.localId])
        .first();

      const acknowledgedRevision =
        typeof updates.acknowledgedRevision === 'number'
          ? updates.acknowledgedRevision
          : undefined;

      if (identity?.id !== undefined) {
        await syncIdentityMapTable.update(identity.id, {
          ...(typeof acknowledgedRevision === 'number'
            ? { remoteRevision: Math.max(identity.remoteRevision ?? 0, acknowledgedRevision) }
            : {}),
          ...(entry.operationType === 'delete' ? { remoteDeleted: true } : {}),
          updatedAt: new Date(transactionNow.getTime()),
        });
      }

      if (typeof updates.acknowledgedRevision === 'number' && entry.entityType === 'part') {
        const part = await partsTable.get(entry.localId);
        if (part && (part.userId ?? 'local') === userId) {
          await partsTable.update(entry.localId, {
            syncRevision: Math.max(part.syncRevision ?? 0, updates.acknowledgedRevision),
          });
        }
      }

      if (typeof updates.acknowledgedRevision === 'number' && entry.entityType === 'oilChange') {
        const localId = Number(entry.localId);
        if (Number.isSafeInteger(localId) && localId > 0) {
          const oilChange = await oilChangesTable.get(localId);
          if (oilChange && (oilChange.userId ?? 'local') === userId) {
            await oilChangesTable.update(localId, {
              syncRevision: Math.max(oilChange.syncRevision ?? 0, updates.acknowledgedRevision),
            });
          }
        }
      }
    }
    if (isSessionCurrent && !isSessionCurrent()) throw new Error('Outbox completion was fenced by an auth session change.');
    return true;
  });
}

export interface RenewOutboxClaimOptions {
  userId: string;
  sequence: number;
  claimToken: string;
  now?: Date;
  leaseDurationMs: number;
  isSessionCurrent?: () => boolean;
}

/**
 * Extends a live lease without changing its fencing token. Expired claims
 * cannot be resurrected: once the expiry boundary is reached, only a fresh
 * claim may take ownership.
 */
export async function renewOutboxClaim({
  userId,
  sequence,
  claimToken,
  now,
  leaseDurationMs,
  isSessionCurrent,
}: RenewOutboxClaimOptions): Promise<boolean> {
  if (!userId.trim()) throw new Error('An authenticated user ID is required');
  if (!claimToken.trim()) throw new Error('A claim token is required');
  if (!Number.isSafeInteger(sequence) || sequence <= 0) {
    throw new Error('A valid outbox sequence is required');
  }
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error('Lease duration must be a positive finite number');
  }
  if (now && !Number.isFinite(now.getTime())) throw new Error('A valid renewal timestamp is required');

  return db.transaction('rw', syncOutboxTable, async () => {
    if (isSessionCurrent && !isSessionCurrent()) return false;
    const entry = await syncOutboxTable.get(sequence);
    // A delayed transaction must not resurrect a lease using a stale timestamp.
    const transactionNow = new Date(now?.getTime() ?? Date.now());
    if (isSessionCurrent && !isSessionCurrent()) return false;
    if (
      !entry ||
      entry.userId !== userId ||
      entry.status !== 'inFlight' ||
      entry.claimToken !== claimToken ||
      !(entry.leaseExpiresAt instanceof Date) ||
      !Number.isFinite(entry.leaseExpiresAt.getTime()) ||
      entry.leaseExpiresAt.getTime() <= transactionNow.getTime()
    ) {
      return false;
    }

    const proposedExpiry = transactionNow.getTime() + leaseDurationMs;
    if (!Number.isFinite(proposedExpiry) || !Number.isFinite(new Date(proposedExpiry).getTime())) {
      throw new Error('Calculated lease expiry is outside the supported date range');
    }
    // A delayed tab or wall-clock adjustment must never shorten an existing lease.
    const leaseExpiresAt = new Date(
      Math.max(entry.leaseExpiresAt.getTime(), proposedExpiry),
    );
    if (isSessionCurrent && !isSessionCurrent()) return false;
    const updated = await syncOutboxTable.update(sequence, { leaseExpiresAt });
    if (isSessionCurrent && !isSessionCurrent()) throw new Error('Outbox lease renewal was fenced by an auth session change.');
    return updated === 1;
  });
}


export interface BlockPendingOutboxOptions {
  userId: string;
  sequence: number;
  now?: Date;
  isSessionCurrent?: () => boolean;
}

/**
 * Persists a fail-closed eligibility result. Waiting dependencies remain
 * pending; only structurally blocked operations move to the blocked state.
 */
export async function blockPendingOutboxOperation({
  userId,
  sequence,
  now = new Date(),
  isSessionCurrent,
}: BlockPendingOutboxOptions): Promise<string | null> {
  if (!userId.trim()) throw new Error('An authenticated user ID is required');
  if (!Number.isSafeInteger(sequence) || sequence <= 0) {
    throw new Error('A valid outbox sequence is required');
  }
  if (now && !Number.isFinite(now.getTime())) throw new Error('A valid eligibility timestamp is required');

  return db.transaction('rw', syncOutboxTable, async () => {
    if (isSessionCurrent && !isSessionCurrent()) return null;
    const entry = await syncOutboxTable.get(sequence);
    if ((isSessionCurrent && !isSessionCurrent()) || !entry || entry.userId !== userId || entry.status !== 'pending') return null;

    const inFlightEntries = await syncOutboxTable
      .where('[userId+status]')
      .equals([userId, 'inFlight'])
      .toArray();
    if (inFlightEntries.length > 0) return null;

    if (entry.nextAttemptAt !== undefined && entry.nextAttemptAt !== null &&
      (!(entry.nextAttemptAt instanceof Date) || !Number.isFinite(entry.nextAttemptAt.getTime()))) {
      const reason = 'Invalid nextAttemptAt timestamp.';
      if (isSessionCurrent && !isSessionCurrent()) return null;
      await syncOutboxTable.update(sequence, {
        status: 'blocked', blockedReason: reason, lastError: reason,
      });
      if (isSessionCurrent && !isSessionCurrent()) throw new Error('Outbox block was fenced by an auth session change.');
      return reason;
    }

    const relatedEntityEntries = await syncOutboxTable
      .where('userId')
      .equals(userId)
      .filter((candidate) =>
        candidate.entityType === entry.entityType &&
        candidate.localId === entry.localId &&
        typeof candidate.sequence === 'number' &&
        candidate.sequence < sequence,
      )
      .toArray();
    const dependencyEntries = await Promise.all(
      (entry.dependsOnOperationIds ?? []).map((operationId) =>
        syncOutboxTable.where('operationId').equals(operationId).first(),
      ),
    );
    const eligibility = evaluateOutboxEligibility(
      entry,
      relatedEntityEntries,
      dependencyEntries,
      now ?? new Date(),
    );
    if (eligibility.status !== 'blocked' || (isSessionCurrent && !isSessionCurrent())) return null;

    await syncOutboxTable.update(sequence, {
      status: 'blocked',
      blockedReason: eligibility.reason,
      lastError: eligibility.reason,
      claimToken: undefined,
      claimedAt: undefined,
      leaseExpiresAt: undefined,
    });
    if (isSessionCurrent && !isSessionCurrent()) throw new Error('Outbox block was fenced by an auth session change.');
    return eligibility.reason;
  });
}
