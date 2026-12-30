import { withIndexedDbMutationLock } from './indexedDbCoordination';
import localDb, { LocalReceiptPhotoJob, ReceiptPhotoJobAction, receiptPhotoJobsTable } from './localDb';

export const RECEIPT_PHOTO_JOB_MAX_ATTEMPTS = 8;
export const RECEIPT_PHOTO_JOB_LEASE_MS = 60_000;
const MIN_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

export interface ClaimedReceiptPhotoJob extends LocalReceiptPhotoJob {
  id: number;
  claimToken: string;
}

/** Bounded exponential retry delay. The first retry waits 60 seconds. */
export function getReceiptPhotoRetryDelayMs(attemptCount: number): number {
  if (!Number.isSafeInteger(attemptCount) || attemptCount < 1) {
    throw new Error('Receipt photo attempt count must be a positive safe integer.');
  }
  return Math.min(
    MAX_RETRY_DELAY_MS,
    Math.max(MIN_RETRY_DELAY_MS, MIN_RETRY_DELAY_MS * 2 ** attemptCount),
  );
}

export function createReceiptPhotoJobId(
  operationId: string,
  photoId: string,
  action: ReceiptPhotoJobAction,
): string {
  if (!operationId || !/^[A-Za-z0-9_-]{1,128}$/.test(operationId)) {
    throw new Error('Invalid receipt photo operation ID.');
  }
  if (action !== 'upload' && action !== 'delete') {
    throw new Error('Unsupported receipt photo job action.');
  }
  validateJobInput('receipt-photo-owner', photoId);
  return `${operationId}_${photoId}_${action}`;
}

function validateJobInput(userId: string, photoId: string): void {
  if (!userId || userId.includes('/') || !/^[A-Za-z0-9_-]{1,128}$/.test(photoId)) {
    throw new Error('Invalid receipt photo owner or ID.');
  }
}

/**
 * Persists one durable upload/delete intent in the caller's active Dexie
 * transaction. Call only at the owning record's save/delete boundary, never
 * when a photo is merely attached to an unsaved form.
 */
export async function enqueueReceiptPhotoJobInTransaction(
  userId: string,
  photoId: string,
  action: ReceiptPhotoJobAction,
  now = new Date(),
  stableJobId?: string,
): Promise<string> {
  validateJobInput(userId, photoId);
  if (action !== 'upload' && action !== 'delete') {
    throw new Error('Unsupported receipt photo job action.');
  }
  const jobId = stableJobId ?? crypto.randomUUID();
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(jobId)) {
    throw new Error('Invalid receipt photo job ID.');
  }
  await receiptPhotoJobsTable.add({
    jobId, userId, photoId, action, status: 'pending',
    attemptCount: 0, createdAt: now, nextAttemptAt: now,
  });
  return jobId;
}

/** Adds a durable job independently when no owning-record transaction exists. */
export async function enqueueReceiptPhotoJob(
  userId: string,
  photoId: string,
  action: ReceiptPhotoJobAction,
): Promise<string> {
  return withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable], () =>
      enqueueReceiptPhotoJobInTransaction(userId, photoId, action),
    ),
  );
}

/** Atomically leases due jobs for one authenticated owner. */
export async function claimReceiptPhotoJobs(
  userId: string,
  limit = 5,
  now = new Date(),
  isSessionCurrent?: () => boolean,
): Promise<ClaimedReceiptPhotoJob[]> {
  if (!userId || userId.includes('/')) throw new Error('Invalid receipt photo owner.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) {
    throw new Error('Receipt photo claim limit must be between 1 and 25.');
  }

  return withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable], async () => {
      if (isSessionCurrent && !isSessionCurrent()) return [];
      const candidates = await receiptPhotoJobsTable
        .where('userId')
        .equals(userId)
        .toArray();
      if (isSessionCurrent && !isSessionCurrent()) return [];
      const due = candidates
        .filter((job) =>
          (job.status === 'pending' && (!job.nextAttemptAt || job.nextAttemptAt <= now)) ||
          (job.status === 'inFlight' && Boolean(job.leaseExpiresAt && job.leaseExpiresAt <= now)),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit);

      const claimed: ClaimedReceiptPhotoJob[] = [];
      for (const job of due) {
        if (isSessionCurrent && !isSessionCurrent()) break;
        if (job.id === undefined) continue;
        const claimToken = crypto.randomUUID();
        const attemptCount = job.attemptCount + 1;
        await receiptPhotoJobsTable.update(job.id, {
          status: 'inFlight',
          attemptCount,
          claimToken,
          leaseExpiresAt: new Date(now.getTime() + RECEIPT_PHOTO_JOB_LEASE_MS),
          lastError: undefined,
        });
        if (isSessionCurrent && !isSessionCurrent()) throw new Error('Receipt photo claim was fenced by an auth session change.');
        claimed.push({
          ...job,
          status: 'inFlight',
          attemptCount,
          claimToken,
          leaseExpiresAt: new Date(now.getTime() + RECEIPT_PHOTO_JOB_LEASE_MS),
        } as ClaimedReceiptPhotoJob);
      }
      return claimed;
    }),
  );
}

/** Release a local lease when no cloud lease was acquired; do not consume a retry. */
export async function releaseReceiptPhotoJob(
  jobId: string,
  claimToken: string,
  now = new Date(),
  isSessionCurrent?: () => boolean,
): Promise<boolean> {
  return withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable], async () => {
      if (isSessionCurrent && !isSessionCurrent()) return false;
      const job = await receiptPhotoJobsTable.where('jobId').equals(jobId).first();
      if ((isSessionCurrent && !isSessionCurrent()) || !job || job.status !== 'inFlight' || job.claimToken !== claimToken || job.id === undefined) {
        return false;
      }
      if (isSessionCurrent && !isSessionCurrent()) return false;
      await receiptPhotoJobsTable.update(job.id, {
        status: 'pending',
        attemptCount: Math.max(0, job.attemptCount - 1),
        claimToken: undefined,
        leaseExpiresAt: undefined,
        nextAttemptAt: now,
      });
      if (isSessionCurrent && !isSessionCurrent()) throw new Error('Receipt photo release was fenced by an auth session change.');
      return true;
    }),
  );
}

/** Complete only the exact lease holder; stale workers cannot acknowledge a reclaimed job. */
export async function completeReceiptPhotoJob(
  jobId: string,
  claimToken: string,
  now = new Date(),
  isSessionCurrent?: () => boolean,
): Promise<boolean> {
  return withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable], async () => {
      if (isSessionCurrent && !isSessionCurrent()) return false;
      const job = await receiptPhotoJobsTable.where('jobId').equals(jobId).first();
      if ((isSessionCurrent && !isSessionCurrent()) || !job || job.status !== 'inFlight' || job.claimToken !== claimToken || job.id === undefined) {
        return false;
      }
      if (isSessionCurrent && !isSessionCurrent()) return false;
      await receiptPhotoJobsTable.update(job.id, {
        status: 'completed',
        completedAt: now,
        claimToken: undefined,
        leaseExpiresAt: undefined,
        nextAttemptAt: undefined,
        lastError: undefined,
      });
      if (isSessionCurrent && !isSessionCurrent()) throw new Error('Receipt photo completion was fenced by an auth session change.');
      return true;
    }),
  );
}

/** Retry transient failures with bounded backoff; exhausted jobs remain visible as blocked. */
export async function failReceiptPhotoJob(
  jobId: string,
  claimToken: string,
  error: unknown,
  now = new Date(),
  permanent = false,
  isSessionCurrent?: () => boolean,
): Promise<boolean> {
  return withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable], async () => {
      if (isSessionCurrent && !isSessionCurrent()) return false;
      const job = await receiptPhotoJobsTable.where('jobId').equals(jobId).first();
      if ((isSessionCurrent && !isSessionCurrent()) || !job || job.status !== 'inFlight' || job.claimToken !== claimToken || job.id === undefined) {
        return false;
      }
      if (isSessionCurrent && !isSessionCurrent()) return false;
      const exhausted = permanent || job.attemptCount >= RECEIPT_PHOTO_JOB_MAX_ATTEMPTS;
      await receiptPhotoJobsTable.update(job.id, {
        status: exhausted ? 'blocked' : 'pending',
        nextAttemptAt: exhausted
          ? undefined
          : new Date(now.getTime() + getReceiptPhotoRetryDelayMs(job.attemptCount)),
        claimToken: undefined,
        leaseExpiresAt: undefined,
        lastError: error instanceof Error ? error.message : String(error),
      });
      if (isSessionCurrent && !isSessionCurrent()) throw new Error('Receipt photo failure update was fenced by an auth session change.');
      return true;
    }),
  );
}
