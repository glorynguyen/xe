import { auth } from './firebase';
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
  type ClaimedFirestoreReceiptPhotoIntent,
} from './firestoreReceiptPhotoIntentLifecycle';
import { reconcileReceiptPhotoIntents } from './receiptPhotoIntentReconciliation';

export interface ReceiptPhotoWorkerResult {
  claimed: number;
  cloudClaimed: number;
  completed: number;
  failed: number;
  skipped: number;
  stale: number;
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
 * reused as a cloud token. This runner remains dormant (no startup/scheduler hook).
 */
export async function processReceiptPhotoJobs(
  userId: string,
  limit = 5,
  now = new Date(),
): Promise<ReceiptPhotoWorkerResult> {
  assertCurrentOwner(userId);
  await reconcileReceiptPhotoIntents(userId, 100);
  assertCurrentOwner(userId);

  const jobs = await claimReceiptPhotoJobs(userId, limit, now);
  const result: ReceiptPhotoWorkerResult = {
    claimed: jobs.length,
    cloudClaimed: 0,
    completed: 0,
    failed: 0,
    skipped: 0,
    stale: 0,
  };

  for (const job of jobs) {
    if (!isCurrentOwner(userId)) {
      result.stale += 1;
      continue;
    }

    let cloudClaim: ClaimedFirestoreReceiptPhotoIntent | null;
    try {
      cloudClaim = await claimFirestoreReceiptPhotoIntent(userId, job.jobId, now);
    } catch (error) {
      await releaseReceiptPhotoJob(job.jobId, job.claimToken);
      throw error;
    }

    // No cloud intent, an active lease on another device, or a cloud terminal
    // state: release our local lease without consuming a local retry attempt.
    if (!cloudClaim) {
      const released = await releaseReceiptPhotoJob(job.jobId, job.claimToken);
      if (released) result.skipped += 1;
      else result.stale += 1;
      continue;
    }
    result.cloudClaimed += 1;

    if (!isCurrentOwner(userId)) {
      result.stale += 1;
      continue;
    }

    try {
      await performJob(userId, job);
      if (!isCurrentOwner(userId)) {
        result.stale += 1;
        continue;
      }

      // Complete the cross-device lease first. If this acknowledgement is
      // ambiguous/fails, leave the local lease untouched for later reconciliation.
      const cloudCompleted = await completeFirestoreReceiptPhotoIntent(cloudClaim);
      if (!cloudCompleted) {
        result.stale += 1;
        continue;
      }
      const localCompleted = await completeReceiptPhotoJob(job.jobId, job.claimToken);
      if (localCompleted) result.completed += 1;
      else result.stale += 1;
    } catch (error) {
      if (!isCurrentOwner(userId)) {
        result.stale += 1;
        continue;
      }

      const permanent = error instanceof MissingReceiptPhotoBlobError;
      try {
        const cloudFailed = await failFirestoreReceiptPhotoIntent(
          cloudClaim, error, new Date(), permanent,
        );
        if (!cloudFailed) {
          result.stale += 1;
          continue;
        }
        const localFailed = await failReceiptPhotoJob(
          job.jobId, job.claimToken, error, new Date(), permanent,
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

function assertCurrentOwner(userId: string): void {
  if (!userId || auth.currentUser?.uid !== userId) {
    throw new Error('Receipt photo worker requires the matching authenticated account.');
  }
}

function isCurrentOwner(userId: string): boolean {
  return auth.currentUser?.uid === userId;
}

async function performJob(userId: string, job: ClaimedReceiptPhotoJob): Promise<void> {
  if (job.userId !== userId) {
    throw new Error('Receipt photo job owner does not match the active account.');
  }

  if (job.action === 'upload') {
    const blob = await getPhotoBlob(job.photoId);
    if (!blob) throw new MissingReceiptPhotoBlobError(job.photoId);
    if (!isCurrentOwner(userId)) return;
    await uploadPhotoCloud(userId, job.photoId, blob);
    return;
  }

  if (job.action === 'delete') {
    await deletePhotoCloud(userId, job.photoId);
    if (!isCurrentOwner(userId)) return;
    await deletePhotoLocal(job.photoId);
    return;
  }

  throw new Error('Unsupported receipt photo job action.');
}
