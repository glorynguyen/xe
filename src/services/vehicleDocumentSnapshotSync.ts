import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { reconcileVehicleDocumentSnapshots } from './vehicleDocumentSnapshotReconciliation';

/** Mirrors the complete owner-scoped server view into Dexie, serializing async reconciliation. */
export function subscribeVehicleDocumentSnapshots(userId: string): () => void {
  if (!userId.trim()) throw new Error('Vehicle Document snapshot subscription requires an account ID.');
  let stopped = false;
  let queue = Promise.resolve();
  const enqueue = (snapshots: Array<{ id: string; data: Record<string, unknown> }>) => {
    queue = queue.then(async () => {
      if (!stopped) await reconcileVehicleDocumentSnapshots(userId, snapshots);
    }).catch((error) => {
      console.error('Vehicle Document snapshot reconciliation failed:', error);
    });
  };

  const documentsQuery = query(
    collection(db, 'vehicleDocuments'),
    where('userId', '==', userId),
  );
  const unsubscribe = onSnapshot(
    documentsQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      enqueue(snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
      })));
    },
    (error) => console.error('Vehicle Document snapshot listener failed:', error),
  );

  return () => {
    stopped = true;
    unsubscribe();
  };
}
