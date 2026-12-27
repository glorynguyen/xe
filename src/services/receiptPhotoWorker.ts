import { auth } from './firebase';
import { deletePhotoCloud, deletePhotoLocal, getPhotoBlob, uploadPhotoCloud } from './photoService';
import {
  claimReceiptPhotoJobs,
  completeReceiptPhotoJob,
  failReceiptPhotoJob,
  type ClaimedReceiptPhotoJob,
} from './receiptPhotoJobs';

export interface ReceiptPhotoWorkerResult {
  claimed: number;
  completed: number;
  failed: number;
  stale: number;
}

export class MissingReceiptPhotoBlobError extends Error {
  constructor(photoId: string) {
    super(`Local receipt photo blob is missing: ${photoId}`);
    this.name = 'MissingReceiptPhotoBlobError';
  }
}

/**
 * Processes a bounded batch for the currently authenticated account.
 *
 * This function is deliberately not scheduled or invoked by app startup. A future
 * activation change must explicitly call it from an authenticated, user-approved
 * sync lifecycle. The caller-supplied UID is checked against Firebase Auth before
 * claiming and again before every side effect/acknowledgement.
 */
export async function processReceiptPhotoJobs(
  userId: string,
  limit = 5,
  now = new Date(),
): Promise<ReceiptPhotoWorkerResult> {
  if (!userId || auth.currentUser?.uid !== userId) {
    throw new Error('Receipt photo worker requires the matching authenticated account.');
  }

  const jobs = await claimReceiptPhotoJobs(userId, limit, now);
  const result: ReceiptPhotoWorkerResult = {
    claimed: jobs.length,
    completed: 0,
    failed: 0,
    stale: 0,
  };

  for (const job of jobs) {
    if (!isCurrentOwner(userId)) {
      result.stale += 1;
      continue;
    }

    try {
      await performJob(userId, job);
      // Account switches during a network request must not let the old session
      // acknowledge work or remove local data for the newly active account.
      if (!isCurrentOwner(userId)) {
        result.stale += 1;
        continue;
      }
      const completed = await completeReceiptPhotoJob(job.jobId, job.claimToken);
      if (completed) result.completed += 1;
      else result.stale += 1;
    } catch (error) {
      if (!isCurrentOwner(userId)) {
        result.stale += 1;
        continue;
      }
      const permanent = error instanceof MissingReceiptPhotoBlobError;
      const failed = await failReceiptPhotoJob(job.jobId, job.claimToken, error, new Date(), permanent);
      if (failed) result.failed += 1;
      else result.stale += 1;
    }
  }

  return result;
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
    // Cloud deletion is idempotent. If the process crashes before the job ack,
    // retrying the delete is safe and the local blob can be removed again.
    await deletePhotoLocal(job.photoId);
    return;
  }

  throw new Error('Unsupported receipt photo job action.');
}
