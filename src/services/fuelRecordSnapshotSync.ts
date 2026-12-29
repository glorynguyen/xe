import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { reconcileFuelRecordSnapshots } from './fuelRecordSnapshotReconciliation';

/** Mirrors the complete owner-scoped Fuel Record server view into Dexie. */
export function subscribeFuelRecordSnapshots(userId: string): () => void {
  if (!userId.trim()) throw new Error('Fuel Record snapshot subscription requires an account ID.');
  let stopped = false;
  let queue = Promise.resolve();
  const unsubscribe = onSnapshot(
    query(collection(db, 'fuelRecords'), where('userId', '==', userId)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const documents = snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
      }));
      queue = queue.then(async () => {
        if (!stopped) await reconcileFuelRecordSnapshots(userId, documents);
      }).catch((error) => {
        console.error('Fuel Record snapshot reconciliation failed:', error);
      });
    },
    (error) => console.error('Fuel Record snapshot listener failed:', error),
  );
  return () => {
    stopped = true;
    unsubscribe();
  };
}
