import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  withIndexedDbExclusiveLock,
  withIndexedDbMutationLock,
} from './indexedDbCoordination';

describe('IndexedDB coordination locks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs a mutation under a shared Web Lock', async () => {
    const request = vi.fn(async <T>(_name: string, _options: { mode: 'shared' | 'exclusive' }, callback: () => Promise<T>) => callback());
    vi.stubGlobal('navigator', { locks: { request } });
    const operation = vi.fn(async () => 'saved');

    await expect(withIndexedDbMutationLock(operation)).resolves.toBe('saved');
    expect(request).toHaveBeenCalledWith(
      'oil-reminder:indexeddb-coordination',
      { mode: 'shared' },
      operation,
    );
  });

  it('runs a migration under an exclusive Web Lock', async () => {
    const request = vi.fn(async <T>(_name: string, _options: { mode: 'shared' | 'exclusive' }, callback: () => Promise<T>) => callback());
    vi.stubGlobal('navigator', { locks: { request } });
    const operation = vi.fn(async () => 'migrated');

    await expect(withIndexedDbExclusiveLock('migration', operation)).resolves.toBe('migrated');
    expect(request).toHaveBeenCalledWith(
      'oil-reminder:indexeddb-coordination',
      { mode: 'exclusive' },
      operation,
    );
  });

  it('fails closed when Web Locks are unavailable', async () => {
    vi.stubGlobal('navigator', {});
    await expect(withIndexedDbMutationLock(async () => undefined)).rejects.toThrow(
      'Web Locks are unavailable',
    );
    await expect(withIndexedDbExclusiveLock('migration', async () => undefined)).rejects.toThrow(
      'Web Locks are unavailable',
    );
  });

  it('propagates operation failures and releases the lock through Web Locks', async () => {
    const failure = new Error('mutation failed');
    const request = vi.fn(async <T>(_name: string, _options: { mode: 'shared' | 'exclusive' }, callback: () => Promise<T>) => callback());
    vi.stubGlobal('navigator', { locks: { request } });

    await expect(withIndexedDbMutationLock(async () => { throw failure; })).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
