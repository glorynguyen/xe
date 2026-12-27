import { syncCoordinationTable } from './localDb';

const LOCK_NAME = 'oil-reminder:indexeddb-coordination';
const GATE_ID = 'exclusive-operation';

type LockManagerLike = {
  request<T>(name: string, options: { mode: 'shared' | 'exclusive' }, callback: () => Promise<T>): Promise<T>;
};

function getLockManager(): LockManagerLike {
  const manager = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { locks?: LockManagerLike }).locks
    : undefined;
  if (!manager) {
    throw new Error('Web Locks are unavailable; IndexedDB writes are blocked to protect migration consistency.');
  }
  return manager;
}

export async function withIndexedDbMutationLock<T>(operation: () => Promise<T>): Promise<T> {
  const locks = getLockManager();
  // Acquiring exclusive proves no prior exclusive operation is still alive.
  // A remaining marker therefore belongs to a crashed tab and can be cleared.
  await locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
    const marker = await syncCoordinationTable.get(GATE_ID);
    if (marker) await syncCoordinationTable.delete(GATE_ID);
  });
  return locks.request(LOCK_NAME, { mode: 'shared' }, operation);
}

export async function withIndexedDbExclusiveLock<T>(
  purpose: string,
  operation: () => Promise<T>,
): Promise<T> {
  const locks = getLockManager();
  return locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
    const token = crypto.randomUUID();
    await syncCoordinationTable.put({ id: GATE_ID, token, purpose, startedAt: new Date() });
    try {
      return await operation();
    } finally {
      const marker = await syncCoordinationTable.get(GATE_ID);
      if (marker?.token === token) await syncCoordinationTable.delete(GATE_ID);
    }
  });
}
