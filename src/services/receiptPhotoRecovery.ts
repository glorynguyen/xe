import { auth } from './firebase';
import { withIndexedDbMutationLock } from './indexedDbCoordination';
import localDb, {
  receiptPhotoJobsTable,
  receiptPhotosTable,
  type LocalReceiptPhotoJob,
} from './localDb';

export type BlockedReceiptPhotoJob = Pick<
  LocalReceiptPhotoJob,
  'jobId' | 'photoId' | 'action' | 'attemptCount' | 'createdAt' | 'lastError'
>;

export type ReceiptPhotoRecoveryResult =
  | { status: 'requeued' }
  | { status: 'missing-blob' }
  | { status: 'not-found' }
  | { status: 'not-blocked' };

/** Lists only blocked receipt-photo jobs belonging to the active account. */
export async function listBlockedReceiptPhotoJobs(
  userId: string,
): Promise<BlockedReceiptPhotoJob[]> {
  assertCurrentAccount(userId);

  return withIndexedDbMutationLock(async () => {
    const jobs = await receiptPhotoJobsTable.where('userId').equals(userId).toArray();
    return jobs
      .filter((job) => job.status === 'blocked')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map(({ jobId, photoId, action, attemptCount, createdAt, lastError }) => ({
        jobId, photoId, action, attemptCount, createdAt, lastError,
      }));
  });
}

/**
 * Requeues a blocked job only after checking its recovery precondition.
 * Upload jobs require their local Blob to exist; delete jobs are safe to retry
 * because cloud deletion is idempotent. The owner check and state transition
 * happen inside the same coordinated IndexedDB transaction.
 *
 * NOTE: this only resets the local queue. While the matching cloud intent stays
 * `blocked`, the cloud-gated worker skips the job and reconciliation re-marks it
 * blocked. A cloud-side requeue transition must exist before this is wired to UI.
 */
export async function retryBlockedReceiptPhotoJob(
  userId: string,
  jobId: string,
  now = new Date(),
): Promise<ReceiptPhotoRecoveryResult> {
  assertCurrentAccount(userId);
  if (!jobId) throw new Error('Receipt photo job ID is required.');

  return withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable, receiptPhotosTable], async () => {
      const job = await receiptPhotoJobsTable.where('jobId').equals(jobId).first();
      if (!job || job.userId !== userId) return { status: 'not-found' } as const;
      if (job.status !== 'blocked') return { status: 'not-blocked' } as const;

      if (job.action === 'upload') {
        const photo = await receiptPhotosTable.get(job.photoId);
        if (!photo?.blob) return { status: 'missing-blob' } as const;
      }

      if (job.id === undefined) return { status: 'not-found' } as const;
      await receiptPhotoJobsTable.update(job.id, {
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: now,
        claimToken: undefined,
        leaseExpiresAt: undefined,
        lastError: undefined,
      });
      return { status: 'requeued' } as const;
    }),
  );
}

function assertCurrentAccount(userId: string): void {
  if (!userId || auth.currentUser?.uid !== userId) {
    throw new Error('Receipt photo recovery requires the matching authenticated account.');
  }
}
