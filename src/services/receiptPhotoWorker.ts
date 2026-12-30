import { auth } from './firebase';
import { getAuthSessionGeneration } from './authSession';
import { deletePhotoCloud, deletePhotoLocal, getPhotoBlob, uploadPhotoCloud } from './photoService';
import {
  claimReceiptPhotoJobs,
  completeReceiptPhotoJob,
  failReceiptPhotoJob,
  releaseReceiptPhotoJob,
  type ClaimedReceiptPhotoJob,
} from './receiptPhotoJobs';
import {
  claimFirestoreReceiptPhotoIntent,
  completeFirestoreReceiptPhotoIntent,
  failFirestoreReceiptPhotoIntent,
  type FirestoreReceiptPhotoIntentClaimResult,
} from './firestoreReceiptPhotoIntentLifecycle';
import { reconcileReceiptPhotoIntents } from './receiptPhotoIntentReconciliation';

const MISSING_INTENT_RETRY_DELAY_MS = 30_000;
const MAX_RECONCILIATION_PAGES_PER_PASS = 5;
const reconciliationCursors = new Map<string, string>();

export interface ReceiptPhotoWorkerResult {
  claimed: number;
  cloudClaimed: number;
  completed: number;
  failed: number;
  skipped: number;
  stale: number;
  hasMoreReconciliation: boolean;
}

export class MissingReceiptPhotoBlobError extends Error {
  constructor(photoId: string) {
    super(`Local receipt photo blob is missing: ${photoId}`);
    this.name = 'MissingReceiptPhotoBlobError';
  }
}

/**
 * Processes one bounded batch only when the matching Firestore intent lease is
 * acquired. Firestore is the cross-device authority; the local token is never
 * reused as a cloud token. The App-owned sync runtime invokes this bounded runner.
 */
export async function processReceiptPhotoJobs(
  userId: string,
  limit = 5,
  now = new Date(),
  expectedSessionGeneration = getAuthSessionGeneration(),
): Promise<ReceiptPhotoWorkerResult> {
  const isSessionCurrent = () => getAuthSessionGeneration() === expectedSessionGeneration;
  assertCurrentOwner(userId, expectedSessionGeneration);
  let hasMoreReconciliation = false;
  for (let page = 0; page < MAX_RECONCILIATION_PAGES_PER_PASS; page += 1) {
    const cursor = reconciliationCursors.get(userId);
    const reconciliation = await reconcileReceiptPhotoIntents(userId, 100, cursor, isSessionCurrent);
    assertCurrentOwner(userId, expectedSessionGeneration);
    if (reconciliation.hasMore && reconciliation.nextCursor) {
      reconciliationCursors.set(userId, reconciliation.nextCursor);
      hasMoreReconciliation = true;
    } else {
      reconciliationCursors.delete(userId);
      hasMoreReconciliation = false;
      break;
    }
  }
  assertCurrentOwner(userId, expectedSessionGeneration);

  const jobs = await claimReceiptPhotoJobs(userId, limit, now, isSessionCurrent);
  const result: ReceiptPhotoWorkerResult = {
    claimed: jobs.length,
    cloudClaimed: 0,
    completed: 0,
    failed: 0,
    skipped: 0,
    stale: 0,
    hasMoreReconciliation,
  };

  for (const job of jobs) {
    if (!isCurrentOwner(userId, expectedSessionGeneration)) {
      result.stale += 1;
      continue;
    }

    let claimResult: FirestoreReceiptPhotoIntentClaimResult;
    try {
      claimResult = await claimFirestoreReceiptPhotoIntent(userId, job.jobId, now, isSessionCurrent);
    } catch {
      // A failed cloud claim (e.g. offline Firestore) must not abort the batch
      // or burn retries: refund this lease and keep processing remaining jobs.
      const released = await releaseReceiptPhotoJob(
        job.jobId, job.claimToken,
        new Date(now.getTime() + MISSING_INTENT_RETRY_DELAY_MS), isSessionCurrent,
      );
      if (released) result.skipped += 1;
      else result.stale += 1;
      continue;
    }

    // No cloud intent, an active lease on another device, or a cloud terminal
    // state: release our local lease without consuming a local retry attempt,
    // deferring to the cloud retry/lease time so we do not re-poll in a hot loop.
    if (claimResult.outcome === 'skipped') {
      const released = await releaseReceiptPhotoJob(
        job.jobId, job.claimToken,
        claimResult.notBefore ?? new Date(now.getTime() + MISSING_INTENT_RETRY_DELAY_MS), isSessionCurrent,
      );
      if (released) result.skipped += 1;
      else result.stale += 1;
      continue;
    }
    const cloudClaim = claimResult.claim;
    result.cloudClaimed += 1;

    if (!isCurrentOwner(userId, expectedSessionGeneration)) {
      result.stale += 1;
      continue;
    }

    try {
      await performJob(userId, job, expectedSessionGeneration);
      if (!isCurrentOwner(userId, expectedSessionGeneration)) {
        result.stale += 1;
        continue;
      }

      // Complete the cross-device lease first. If this acknowledgement is
      // ambiguous/fails, leave the local lease untouched for later reconciliation.
      // Rules reject acknowledgements once the cloud lease expires, so a side
      // effect slower than the lease is replayed idempotently by the next holder.
      const cloudCompleted = await completeFirestoreReceiptPhotoIntent(cloudClaim, isSessionCurrent);
      if (!cloudCompleted || !isCurrentOwner(userId, expectedSessionGeneration)) {
        result.stale += 1;
        continue;
      }
      const localCompleted = await completeReceiptPhotoJob(job.jobId, job.claimToken, new Date(), isSessionCurrent);
      if (localCompleted) {
        result.completed += 1;
        if (job.action === 'delete' && isCurrentOwner(userId, expectedSessionGeneration)) {
          try {
            await deletePhotoLocal(job.photoId, () => isCurrentOwner(userId, expectedSessionGeneration));
          } catch (cleanupError) {
            console.warn('Receipt photo cloud delete completed but local cleanup failed:', cleanupError);
          }
        }
      } else result.stale += 1;
    } catch (error) {
      if (!isCurrentOwner(userId, expectedSessionGeneration)) {
        result.stale += 1;
        continue;
      }

      const permanent = error instanceof MissingReceiptPhotoBlobError;
      try {
        const cloudFailed = await failFirestoreReceiptPhotoIntent(
          cloudClaim, error, new Date(), permanent, isSessionCurrent,
        );
        if (!cloudFailed) {
          result.stale += 1;
          continue;
        }
        const localFailed = await failReceiptPhotoJob(
          job.jobId, job.claimToken, error, new Date(), permanent, isSessionCurrent,
        );
        if (localFailed) result.failed += 1;
        else result.stale += 1;
      } catch {
        // A cloud failure acknowledgement can be ambiguous. Do not mutate the
        // local retry state; reconciliation will repair it after cloud state settles.
        result.stale += 1;
      }
    }
  }

  return result;
}

function assertCurrentOwner(userId: string, expectedSessionGeneration: number): void {
  if (!userId || auth.currentUser?.uid !== userId || getAuthSessionGeneration() !== expectedSessionGeneration) {
    throw new Error('Receipt photo worker requires the matching authenticated account.');
  }
}

function isCurrentOwner(userId: string, expectedSessionGeneration: number): boolean {
  return auth.currentUser?.uid === userId && getAuthSessionGeneration() === expectedSessionGeneration;
}

async function performJob(userId: string, job: ClaimedReceiptPhotoJob, expectedSessionGeneration: number): Promise<void> {
  if (job.userId !== userId) {
    throw new Error('Receipt photo job owner does not match the active account.');
  }

  if (job.action === 'upload') {
    const blob = await getPhotoBlob(job.photoId);
    if (!blob) throw new MissingReceiptPhotoBlobError(job.photoId);
    if (!isCurrentOwner(userId, expectedSessionGeneration)) return;
    await uploadPhotoCloud(userId, job.photoId, blob);
    return;
  }

  if (job.action === 'delete') {
    if (!isCurrentOwner(userId, expectedSessionGeneration)) return;
    await deletePhotoCloud(userId, job.photoId);
    return;
  }

  throw new Error('Unsupported receipt photo job action.');
}
