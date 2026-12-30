import {
  deleteField,
  doc,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';

export const FIRESTORE_RECEIPT_PHOTO_JOB_LEASE_MS = 60_000;
export const FIRESTORE_RECEIPT_PHOTO_JOB_MAX_ATTEMPTS = 8;

export interface ClaimedFirestoreReceiptPhotoIntent {
  jobId: string;
  userId: string;
  claimToken: string;
  attemptCount: number;
}

export type FirestoreReceiptPhotoIntentClaimResult =
  | { outcome: 'claimed'; claim: ClaimedFirestoreReceiptPhotoIntent }
  | { outcome: 'skipped'; notBefore?: Date };

function assertOwner(userId: string, isSessionCurrent?: () => boolean): void {
  if (!userId || userId.includes('/') || auth.currentUser?.uid !== userId || (isSessionCurrent && !isSessionCurrent())) {
    throw new Error('Receipt photo intent lifecycle requires the matching authenticated account.');
  }
}

function createClaimToken(): string {
  return crypto.randomUUID();
}

/**
 * Claims a pending intent (or reclaims an expired lease) using a fenced token.
 * A skip carries the cloud-side earliest retry time so callers can defer their
 * local lease instead of re-polling Firestore in a hot loop.
 */
export async function claimFirestoreReceiptPhotoIntent(
  userId: string,
  jobId: string,
  now = new Date(),
  isSessionCurrent?: () => boolean,
): Promise<FirestoreReceiptPhotoIntentClaimResult> {
  assertOwner(userId, isSessionCurrent);
  if (!jobId || jobId.includes('/')) throw new Error('Invalid receipt photo intent ID.');

  const reference = doc(db, 'receiptPhotoJobs', jobId);
  const claimToken = createClaimToken();

  return runTransaction(db, async (transaction) => {
    assertOwner(userId, isSessionCurrent);
    const snapshot = await transaction.get(reference);
    assertOwner(userId, isSessionCurrent);
    if (!snapshot.exists()) return { outcome: 'skipped' };

    const data = snapshot.data();
    if (data.userId !== userId) {
      throw new Error('Receipt photo intent belongs to another account.');
    }

    const retryDue = !(data.nextAttemptAt instanceof Timestamp) || data.nextAttemptAt.toDate().getTime() <= now.getTime();
    const leaseExpired =
      data.status === 'inFlight' &&
      data.leaseExpiresAt instanceof Timestamp &&
      data.leaseExpiresAt.toDate().getTime() <= now.getTime();
    if ((data.status !== 'pending' || !retryDue) && !leaseExpired) {
      const notBefore =
        data.status === 'pending' && data.nextAttemptAt instanceof Timestamp
          ? data.nextAttemptAt.toDate()
          : data.status === 'inFlight' && data.leaseExpiresAt instanceof Timestamp
            ? data.leaseExpiresAt.toDate()
            : undefined;
      return { outcome: 'skipped', ...(notBefore ? { notBefore } : {}) };
    }

    const attemptCount = Number(data.attemptCount);
    if (!Number.isSafeInteger(attemptCount) || attemptCount < 0 ||
        attemptCount >= FIRESTORE_RECEIPT_PHOTO_JOB_MAX_ATTEMPTS) {
      return { outcome: 'skipped' };
    }

    assertOwner(userId, isSessionCurrent);
    transaction.update(reference, {
      status: 'inFlight',
      attemptCount: attemptCount + 1,
      claimToken,
      leaseExpiresAt: Timestamp.fromDate(
        new Date(now.getTime() + FIRESTORE_RECEIPT_PHOTO_JOB_LEASE_MS),
      ),
      nextAttemptAt: deleteField(),
      lastError: deleteField(),
    });
    assertOwner(userId, isSessionCurrent);

    return {
      outcome: 'claimed',
      claim: { jobId, userId, claimToken, attemptCount: attemptCount + 1 },
    };
  });
}

/** Acknowledge only the current lease holder; stale workers cannot complete a reclaimed intent. */
export async function completeFirestoreReceiptPhotoIntent(
  claim: ClaimedFirestoreReceiptPhotoIntent,
  isSessionCurrent?: () => boolean,
): Promise<boolean> {
  assertOwner(claim.userId, isSessionCurrent);
  const reference = doc(db, 'receiptPhotoJobs', claim.jobId);

  return runTransaction(db, async (transaction) => {
    assertOwner(claim.userId, isSessionCurrent);
    const snapshot = await transaction.get(reference);
    assertOwner(claim.userId, isSessionCurrent);
    if (!snapshot.exists()) return false;
    const data = snapshot.data();
    if (
      data.userId !== claim.userId ||
      data.status !== 'inFlight' ||
      data.claimToken !== claim.claimToken
    ) return false;

    assertOwner(claim.userId, isSessionCurrent);
    transaction.update(reference, {
      status: 'completed',
      completedAt: serverTimestamp(),
      // Retain the fencing token on terminal completion so Rules can verify
      // that the caller held the active cloud lease.
      leaseExpiresAt: deleteField(),
      nextAttemptAt: deleteField(),
      lastError: deleteField(),
    });
    assertOwner(claim.userId, isSessionCurrent);
    return true;
  });
}

/** Retry transient errors with bounded backoff; permanent/exhausted intents become blocked. */
export async function failFirestoreReceiptPhotoIntent(
  claim: ClaimedFirestoreReceiptPhotoIntent,
  error: unknown,
  now = new Date(),
  permanent = false,
  isSessionCurrent?: () => boolean,
): Promise<boolean> {
  assertOwner(claim.userId, isSessionCurrent);
  const reference = doc(db, 'receiptPhotoJobs', claim.jobId);
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  const blocked = permanent || claim.attemptCount >= FIRESTORE_RECEIPT_PHOTO_JOB_MAX_ATTEMPTS;
  const delayMs = Math.min(24 * 60 * 60 * 1000, 30_000 * 2 ** claim.attemptCount);

  return runTransaction(db, async (transaction) => {
    assertOwner(claim.userId, isSessionCurrent);
    const snapshot = await transaction.get(reference);
    assertOwner(claim.userId, isSessionCurrent);
    if (!snapshot.exists()) return false;
    const data = snapshot.data();
    if (
      data.userId !== claim.userId ||
      data.status !== 'inFlight' ||
      data.claimToken !== claim.claimToken
    ) return false;

    assertOwner(claim.userId, isSessionCurrent);
    transaction.update(reference, {
      status: blocked ? 'blocked' : 'pending',
      claimToken: claim.claimToken,
      leaseExpiresAt: deleteField(),
      nextAttemptAt: blocked ? deleteField() : Timestamp.fromDate(new Date(now.getTime() + delayMs)),
      lastError: message,
    });
    assertOwner(claim.userId, isSessionCurrent);
    return true;
  });
}
