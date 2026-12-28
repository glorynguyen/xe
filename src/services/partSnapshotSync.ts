import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { reconcilePartSnapshots } from './partSnapshotReconciliation';

/** Mirrors the complete owner-scoped Parts server view into Dexie. */
export function subscribePartSnapshots(userId: string): () => void {
  if (!userId.trim()) throw new Error('Part snapshot subscription requires an account ID.');
  let stopped = false;
  let queue = Promise.resolve();
  const unsubscribe = onSnapshot(
    query(collection(db, 'parts'), where('userId', '==', userId)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const documents = snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
      }));
      queue = queue.then(async () => {
        if (!stopped) await reconcilePartSnapshots(userId, documents);
      }).catch((error) => {
        console.error('Part snapshot reconciliation failed:', error);
      });
    },
    (error) => console.error('Part snapshot listener failed:', error),
  );
  return () => {
    stopped = true;
    unsubscribe();
  };
}
