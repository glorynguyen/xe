import {
  collection,
  type DocumentSnapshot,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { withIndexedDbMutationLock } from './indexedDbCoordination';
import localDb, { receiptPhotoJobsTable, receiptPhotosTable, type LocalReceiptPhotoJob } from './localDb';

const MAX_PAGE_SIZE = 100;

type CloudIntentStatus = 'pending' | 'inFlight' | 'completed' | 'blocked';

interface CloudReceiptPhotoIntent {
  jobId: string;
  userId: string;
  photoId: string;
  action: 'upload' | 'delete';
  status: CloudIntentStatus;
  attemptCount: number;
  createdAt: Date;
  nextAttemptAt?: Date;
  completedAt?: Date;
  lastError?: string;
}


/**
 * Wakes the account sync runtime when another client publishes a receipt-photo
 * intent or acknowledges a terminal state. The initial snapshot is ignored
 * because startup reconciliation runs independently. inFlight lease churn is
 * ignored to prevent cross-device wake loops.
 */
export function subscribeToReceiptPhotoIntentChanges(
  userId: string,
  onChange: () => void,
  onError?: (error: Error) => void,
): () => void {
  assertCurrentAccount(userId);
  const intentsQuery = query(collection(db, 'receiptPhotoJobs'), where('userId', '==', userId));
  let initialized = false;
  const knownStatuses = new Map<string, unknown>();

  return onSnapshot(intentsQuery, (snapshot) => {
    if (auth.currentUser?.uid !== userId) return;
    if (!initialized) {
      initialized = true;
      for (const document of snapshot.docs) knownStatuses.set(document.id, document.data().status);
      return;
    }
    let shouldWake = false;
    for (const change of snapshot.docChanges()) {
      if (change.type === 'removed') {
        knownStatuses.delete(change.doc.id);
        continue;
      }
      const status = change.doc.data().status;
      const previousStatus = knownStatuses.get(change.doc.id);
      knownStatuses.set(change.doc.id, status);
      if (status !== previousStatus &&
          (status === 'pending' || status === 'completed' || status === 'blocked')) {
        shouldWake = true;
      }
    }
    if (shouldWake) onChange();
  }, (error) => {
    if (auth.currentUser?.uid === userId) onError?.(error);
  });
}

export interface ReceiptPhotoIntentReconciliationResult {
  imported: number;
  markedCompleted: number;
  markedBlocked: number;
  alreadyCurrent: number;
  skippedInFlight: number;
  skippedInvalid: number;
  skippedMissingBlob: number;
  hasMore: boolean;
  nextCursor?: string;
}

function assertCurrentAccount(userId: string, isSessionCurrent?: () => boolean): void {
  if (!userId || userId.includes('/') || auth.currentUser?.uid !== userId || (isSessionCurrent && !isSessionCurrent())) {
    throw new Error('Receipt photo reconciliation requires the matching authenticated account.');
  }
}

function asDate(value: unknown): Date | undefined {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (
    value && typeof value === 'object' &&
    'toDate' in value && typeof value.toDate === 'function'
  ) {
    const date = value.toDate();
    if (date instanceof Date && Number.isFinite(date.getTime())) return date;
  }
  return undefined;
}

function parseCloudIntent(
  documentId: string,
  data: Record<string, unknown>,
  userId: string,
): CloudReceiptPhotoIntent | null {
  const createdAt = asDate(data.createdAt);
  const nextAttemptAt = asDate(data.nextAttemptAt);
  const completedAt = asDate(data.completedAt);
  if (
    data.jobId !== documentId ||
    data.userId !== userId ||
    typeof data.photoId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(data.photoId) ||
    (data.action !== 'upload' && data.action !== 'delete') ||
    !(['pending', 'inFlight', 'completed', 'blocked'] as unknown[]).includes(data.status) ||
    !Number.isSafeInteger(data.attemptCount) ||
    (data.attemptCount as number) < 0 ||
    !(createdAt instanceof Date)
  ) return null;

  if (data.status === 'completed' && !completedAt) return null;
  if (data.status === 'blocked' && typeof data.lastError !== 'string') return null;

  return {
    jobId: documentId,
    userId,
    photoId: data.photoId,
    action: data.action,
    status: data.status as CloudIntentStatus,
    attemptCount: data.attemptCount as number,
    createdAt,
    ...(nextAttemptAt ? { nextAttemptAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(typeof data.lastError === 'string' ? { lastError: data.lastError.slice(0, 500) } : {}),
  };
}

/**
 * Reconciles a bounded page of cloud intents into the account-scoped local queue.
 * Cloud terminal states are authoritative: completed/blocked are propagated locally.
 * Existing local terminal states are never downgraded; pending cloud work does not
 * overwrite a local claim/retry state. Cloud inFlight jobs are not newly imported,
 * because their cloud lease token is not a valid local worker lease.
 */
export async function reconcileReceiptPhotoIntents(
  userId: string,
  pageSize = 50,
  cursor?: string,
  isSessionCurrent?: () => boolean,
): Promise<ReceiptPhotoIntentReconciliationResult> {
  assertCurrentAccount(userId, isSessionCurrent);
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new Error(`Receipt photo reconciliation page size must be between 1 and ${MAX_PAGE_SIZE}.`);
  }

  let cursorSnapshot: DocumentSnapshot | undefined;
  if (cursor) {
    const snapshot = await getDoc(doc(db, 'receiptPhotoJobs', cursor));
    assertCurrentAccount(userId, isSessionCurrent);
    if (!snapshot.exists() || snapshot.data().userId !== userId) {
      throw new Error('Receipt photo reconciliation cursor is invalid for the active account.');
    }
    cursorSnapshot = snapshot;
  }

  const constraints = [
    where('userId', '==', userId),
    ...(cursorSnapshot ? [startAfter(cursorSnapshot)] : []),
    limit(pageSize + 1),
  ];
  const cloudSnapshot = await getDocs(query(collection(db, 'receiptPhotoJobs'), ...constraints));
  assertCurrentAccount(userId, isSessionCurrent);
  const page = cloudSnapshot.docs.slice(0, pageSize);
  const result: ReceiptPhotoIntentReconciliationResult = {
    imported: 0,
    markedCompleted: 0,
    markedBlocked: 0,
    alreadyCurrent: 0,
    skippedInFlight: 0,
    skippedInvalid: 0,
    skippedMissingBlob: 0,
    hasMore: cloudSnapshot.docs.length > pageSize,
  };

  await withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable, receiptPhotosTable], async () => {
      assertCurrentAccount(userId, isSessionCurrent);
      for (const cloudDocument of page) {
        assertCurrentAccount(userId, isSessionCurrent);
        const intent = parseCloudIntent(cloudDocument.id, cloudDocument.data(), userId);
        if (!intent) {
          result.skippedInvalid += 1;
          continue;
        }

        const existing = await receiptPhotoJobsTable.where('jobId').equals(intent.jobId).first();
        if (existing && (
          existing.userId !== userId ||
          existing.photoId !== intent.photoId ||
          existing.action !== intent.action
        )) {
          throw new Error('Receipt photo job identity conflicts with another local job.');
        }

        if (intent.status === 'inFlight') {
          result.skippedInFlight += 1;
          continue;
        }

        if (!existing && intent.action === 'upload') {
          const localPhoto = await receiptPhotosTable.get(intent.photoId);
          if (!localPhoto?.blob) {
            // Upload bytes belong to the device that captured the photo. A different
            // device may reconcile the intent but must not claim an upload it cannot fulfill.
            result.skippedMissingBlob += 1;
            continue;
          }
        }

        if (!existing) {
          const localJob: Omit<LocalReceiptPhotoJob, 'id'> = {
            jobId: intent.jobId,
            userId,
            photoId: intent.photoId,
            action: intent.action,
            status: intent.status,
            attemptCount: intent.attemptCount,
            createdAt: intent.createdAt,
            ...(intent.status === 'pending'
              ? { nextAttemptAt: intent.nextAttemptAt ?? intent.createdAt }
              : {}),
            ...(intent.status === 'completed'
              ? { completedAt: intent.completedAt }
              : {}),
            ...(intent.status === 'blocked'
              ? { lastError: intent.lastError ?? 'Cloud receipt photo job is blocked.' }
              : {}),
          };
          await receiptPhotoJobsTable.add(localJob);
          if (intent.status === 'completed' && intent.action === 'delete') {
            // A completed cloud delete is authoritative even if this device
            // never ran the job; remove any locally retained bytes after importing
            // the terminal acknowledgement.
            await receiptPhotosTable.delete(intent.photoId);
          }
          result.imported += 1;
          continue;
        }

        if (existing.id === undefined) {
          throw new Error('Local receipt photo job is missing its IndexedDB primary key.');
        }

        // A locally completed operation must never be downgraded by a stale cloud read.
        if (existing.status === 'completed') {
          if (intent.action === 'delete' && intent.status === 'completed') {
            await receiptPhotosTable.delete(intent.photoId);
          }
          result.alreadyCurrent += 1;
          continue;
        }

        if (intent.status === 'completed') {
          await receiptPhotoJobsTable.update(existing.id, {
            status: 'completed',
            attemptCount: Math.max(existing.attemptCount, intent.attemptCount),
            completedAt: intent.completedAt,
            nextAttemptAt: undefined,
            claimToken: undefined,
            leaseExpiresAt: undefined,
            lastError: undefined,
          });
          if (intent.action === 'delete') {
            await receiptPhotosTable.delete(intent.photoId);
          }
          result.markedCompleted += 1;
          continue;
        }

        if (intent.status === 'blocked') {
          await receiptPhotoJobsTable.update(existing.id, {
            status: 'blocked',
            attemptCount: Math.max(existing.attemptCount, intent.attemptCount),
            nextAttemptAt: undefined,
            claimToken: undefined,
            leaseExpiresAt: undefined,
            lastError: intent.lastError ?? 'Cloud receipt photo job is blocked.',
          });
          result.markedBlocked += 1;
          continue;
        }

        // Cloud pending is not permission to reset local retries or an active local lease.
        result.alreadyCurrent += 1;
      }
      assertCurrentAccount(userId, isSessionCurrent);
    }),
  );

  if (result.hasMore && page.length > 0) {
    result.nextCursor = page[page.length - 1].id;
  }
  return result;
}
