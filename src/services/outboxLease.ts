import db, { syncOutboxTable, type SyncOutboxEntry } from './localDb';

export interface OutboxClaimOptions {
  userId: string;
  sequence: number;
  claimToken: string;
  now?: Date;
  leaseDurationMs: number;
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
 * Atomically claims one due operation for one account.
 *
 * Only pending work and explicitly leased inFlight work whose lease has expired
 * are reclaimable. Legacy inFlight rows without lease metadata are deliberately
 * left untouched; they require an explicit recovery policy.
 */
export async function claimOutboxOperation({
  userId,
  sequence,
  claimToken,
  now = new Date(),
  leaseDurationMs,
}: OutboxClaimOptions): Promise<OutboxClaim | null> {
  if (!userId.trim()) throw new Error('An authenticated user ID is required');
  if (!claimToken.trim()) throw new Error('A claim token is required');
  if (!Number.isSafeInteger(sequence) || sequence <= 0) {
    throw new Error('A valid outbox sequence is required');
  }
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error('Lease duration must be a positive finite number');
  }
  if (Number.isNaN(now.getTime())) throw new Error('A valid claim timestamp is required');

  return db.transaction('rw', syncOutboxTable, async () => {
    const entry = await syncOutboxTable.get(sequence);
    if (!entry || entry.userId !== userId) return null;

    const pendingAndDue = entry.status === 'pending' && isDue(entry, now);
    const expiredLease =
      entry.status === 'inFlight' &&
      entry.leaseExpiresAt instanceof Date &&
      entry.leaseExpiresAt.getTime() <= now.getTime();

    if (!pendingAndDue && !expiredLease) return null;

    const claimedAt = new Date(now.getTime());
    const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs);
    const updated = await syncOutboxTable.update(sequence, {
      status: 'inFlight',
      claimToken,
      claimedAt,
      leaseExpiresAt,
      lastAttemptAt: claimedAt,
      attemptCount: entry.attemptCount + 1,
    });

    if (updated !== 1) return null;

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
  status,
  updates = {},
}: FinishOutboxClaimOptions): Promise<boolean> {
  if (!userId.trim()) throw new Error('An authenticated user ID is required');
  if (!claimToken.trim()) throw new Error('A claim token is required');

  return db.transaction('rw', syncOutboxTable, async () => {
    const entry = await syncOutboxTable.get(sequence);
    if (
      !entry ||
      entry.userId !== userId ||
      entry.status !== 'inFlight' ||
      entry.claimToken !== claimToken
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
    return true;
  });
}
