import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { reconcileOilChangeSnapshots } from './oilChangeSnapshotReconciliation';

/** Mirrors the owner-scoped legacy oilChanges collection without converting it to Maintenance Records. */
export function subscribeOilChangeSnapshots(userId: string): () => void {
  if (!userId.trim()) throw new Error('Legacy Oil Change snapshot subscription requires an account ID.');
  let stopped = false;
  let queue = Promise.resolve();
  const unsubscribe = onSnapshot(
    query(collection(db, 'oilChanges'), where('userId', '==', userId)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const documents = snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
      }));
      queue = queue.then(async () => {
        if (!stopped) await reconcileOilChangeSnapshots(userId, documents);
      }).catch((error) => {
        console.error('Legacy Oil Change snapshot reconciliation failed:', error);
      });
    },
    (error) => console.error('Legacy Oil Change snapshot listener failed:', error),
  );
  return () => {
    stopped = true;
    unsubscribe();
  };
}
