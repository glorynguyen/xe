import {
  collection, onSnapshot, query, where,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  reconcileInspectionChecklistSnapshots,
  reconcileInspectionLogsSnapshot,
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
  );

  const stopChecklist = onSnapshot(
    checklistQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      // Reprocess the full server view on every server-confirmed snapshot.
      // This also retries rows previously skipped because their Vehicle identity
      // had not materialized yet, and handles cache -> server transitions.
      const documents = snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
      }));
      enqueue(() => reconcileInspectionChecklistSnapshots(userId, documents));
    },
    (error) => console.error('Inspection checklist snapshot listener failed:', error),
  );

  const stopLogs = onSnapshot(
    logsQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const documents = snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
      }));
      enqueue(() => reconcileInspectionLogsSnapshot(userId, documents));
    },
    (error) => console.error('Inspection log snapshot listener failed:', error),
  );

  return () => {
    stopped = true;
    stopChecklist();
    stopLogs();
  };
}
