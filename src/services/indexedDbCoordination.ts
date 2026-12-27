type LockManagerLike = {
  request<T>(
    name: string,
    options: { mode: 'shared' | 'exclusive' },
    callback: () => Promise<T>,
  ): Promise<T>;
};

const LOCK_NAME = 'oil-reminder:indexeddb-coordination';

function getLockManager(): LockManagerLike {
  const manager =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { locks?: LockManagerLike }).locks
      : undefined;

  if (!manager) {
    throw new Error(
      'Web Locks are unavailable; IndexedDB writes are blocked to protect migration consistency.',
    );
  }

  return manager;
}

export async function withIndexedDbMutationLock<T>(
  operation: () => Promise<T>,
): Promise<T> {
  return getLockManager().request(LOCK_NAME, { mode: 'shared' }, operation);
}

export async function withIndexedDbExclusiveLock<T>(
  _purpose: string,
  operation: () => Promise<T>,
): Promise<T> {
  return getLockManager().request(LOCK_NAME, { mode: 'exclusive' }, operation);
}
