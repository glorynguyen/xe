import {
  collection,
  type DocumentSnapshot,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { withIndexedDbMutationLock } from './indexedDbCoordination';
import localDb, { receiptPhotoJobsTable } from './localDb';

const MAX_RECEIPT_PHOTO_INTENT_PAGE_SIZE = 100;

interface ReceiptPhotoIntent {
  jobId: string;
  userId: string;
  photoId: string;
  action: 'upload' | 'delete';
  status: 'pending';
  attemptCount: 0;
  recordRevision: number;
  createdAt: Date;
}

export interface ReceiptPhotoIntentImportResult {
  imported: number;
  alreadyPresent: number;
  skippedInvalid: number;
  hasMore: boolean;
  nextCursor?: string;
}

function assertCurrentAccount(userId: string): void {
  if (!userId || userId.includes('/') || auth.currentUser?.uid !== userId) {
    throw new Error('Receipt photo intent import requires the matching authenticated account.');
  }
}

function parseIntent(
  documentIdValue: string,
  data: Record<string, unknown>,
  userId: string,
): ReceiptPhotoIntent | null {
  const photoId = data.photoId;
  const action = data.action;
  const createdAtValue = data.createdAt as { toDate?: () => Date } | undefined;
  const createdAt = createdAtValue?.toDate?.();

  if (
    data.jobId !== documentIdValue ||
    data.userId !== userId ||
    typeof photoId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(photoId) ||
    (action !== 'upload' && action !== 'delete') ||
    data.status !== 'pending' ||
    data.attemptCount !== 0 ||
    typeof data.operationId !== 'string' ||
    data.operationId.length === 0 ||
    data.operationId.length > 128 ||
    !Number.isSafeInteger(data.recordRevision) ||
    (data.recordRevision as number) < 1 ||
    !(createdAt instanceof Date) ||
    !Number.isFinite(createdAt.getTime())
  ) {
    return null;
  }

  return {
    jobId: documentIdValue,
    userId,
    photoId,
    action,
    status: 'pending',
    attemptCount: 0,
    recordRevision: data.recordRevision as number,
    createdAt,
  };
}

/**
 * Copies a bounded page of immutable Firestore receipt-photo intents into the
 * local queue. The Firestore source is read-only: this function never changes
 * cloud intent state and never starts the receipt-photo worker.
 *
 * Pass nextCursor back as cursor to continue through the owner's intents.
 */
export async function importPendingReceiptPhotoIntents(
  userId: string,
  pageSize = 50,
  cursor?: string,
  now = new Date(),
): Promise<ReceiptPhotoIntentImportResult> {
  assertCurrentAccount(userId);
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_RECEIPT_PHOTO_INTENT_PAGE_SIZE) {
    throw new Error(`Receipt photo intent page size must be between 1 and ${MAX_RECEIPT_PHOTO_INTENT_PAGE_SIZE}.`);
  }

  let cursorSnapshot: DocumentSnapshot | undefined;
  if (cursor) {
    const snapshot = await getDoc(doc(db, 'receiptPhotoJobs', cursor));
    if (!snapshot.exists() || snapshot.data().userId !== userId) {
      throw new Error('Receipt photo intent cursor is invalid for the active account.');
    }
    cursorSnapshot = snapshot;
  }

  const constraints = [
    where('userId', '==', userId),
    ...(cursorSnapshot ? [startAfter(cursorSnapshot)] : []),
    limit(pageSize + 1),
  ];
  const snapshot = await getDocs(query(collection(db, 'receiptPhotoJobs'), ...constraints));
  const page = snapshot.docs.slice(0, pageSize);
  const hasMore = snapshot.docs.length > pageSize;
  let imported = 0;
  let alreadyPresent = 0;
  let skippedInvalid = 0;

  await withIndexedDbMutationLock(() =>
    localDb.transaction('rw', [receiptPhotoJobsTable], async () => {
      assertCurrentAccount(userId);

      for (const cloudDocument of page) {
        assertCurrentAccount(userId);
        const intent = parseIntent(cloudDocument.id, cloudDocument.data(), userId);
        if (!intent) {
          skippedInvalid += 1;
          continue;
        }

        const existing = await receiptPhotoJobsTable
          .where('jobId')
          .equals(intent.jobId)
          .first();

        if (existing) {
          if (existing.userId !== userId) {
            throw new Error('Receipt photo job identity conflicts with another local account.');
          }
          // Preserve completed, blocked, and in-flight local state on repeated imports.
          alreadyPresent += 1;
          continue;
        }

        await receiptPhotoJobsTable.add({
          jobId: intent.jobId,
          userId,
          photoId: intent.photoId,
          action: intent.action,
          status: 'pending',
          attemptCount: 0,
          createdAt: intent.createdAt,
          nextAttemptAt: now,
        });
        imported += 1;
      }
      assertCurrentAccount(userId);
    }),
  );

  return {
    imported,
    alreadyPresent,
    skippedInvalid,
    hasMore,
    ...(hasMore && page.length > 0 ? { nextCursor: page[page.length - 1].id } : {}),
  };
}
