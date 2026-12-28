import {
  collection, onSnapshot, orderBy, query, where,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  materializeInspectionChecklistSnapshot,
  materializeInspectionLogSnapshot,
  removeInspectionLogSnapshot,
} from './inspectionSnapshotReconciliation';

/**
 * App-owned, owner-scoped Firestore listeners. Cache-only snapshots are not
 * authoritative for reconciliation; server snapshots are processed serially
 * so a delayed async materialization cannot overtake a later deletion.
 */
export function subscribeInspectionSnapshots(userId: string): () => void {
  if (!userId.trim()) throw new Error('Inspection snapshot subscription requires an account ID.');
  let stopped = false;
  let queue = Promise.resolve();
  const enqueue = (work: () => Promise<unknown>) => {
    queue = queue.then(async () => {
      if (!stopped) await work();
    }).catch((error) => {
      console.error('Inspection snapshot reconciliation failed:', error);
    });
  };

  const checklistQuery = query(
    collection(db, 'inspectionChecklistStates'),
    where('userId', '==', userId),
  );
  const logsQuery = query(
    collection(db, 'inspectionLogs'),
    where('userId', '==', userId),
    orderBy('date', 'desc'),
  );

  const stopChecklist = onSnapshot(
    checklistQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const changed = snapshot.docChanges().filter((change) => change.type !== 'removed');
      for (const change of changed) {
        const document = change.doc;
        enqueue(() => materializeInspectionChecklistSnapshot(userId, {
          id: document.id,
          data: document.data(),
        }));
      }
    },
    (error) => console.error('Inspection checklist snapshot listener failed:', error),
  );

  const stopLogs = onSnapshot(
    logsQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      for (const change of snapshot.docChanges()) {
        const document = change.doc;
        if (change.type === 'removed') {
          enqueue(() => removeInspectionLogSnapshot(userId, document.id));
        } else {
          enqueue(() => materializeInspectionLogSnapshot(userId, {
            id: document.id,
            data: document.data(),
          }));
        }
      }
    },
    (error) => console.error('Inspection log snapshot listener failed:', error),
  );

  return () => {
    stopped = true;
    stopChecklist();
    stopLogs();
  };
}
