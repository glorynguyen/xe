import { beforeEach, describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => {
  let rows: Array<Record<string, any>> = [];
  let nextId = 1;
  const table = {
    add: vi.fn(async (row: Record<string, any>) => {
      rows.push({ ...row, id: nextId++ });
    }),
    where: vi.fn((field: string) => ({
      equals: (value: unknown) => ({
        first: async () => {
          const row = rows.find((item) => item[field] === value);
          return row ? { ...row } : undefined;
        },
      }),
    })),
    update: vi.fn(async (id: number, changes: Record<string, any>) => {
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return 0;
      rows[index] = { ...rows[index], ...changes };
      return 1;
    }),
    reset: () => { rows = []; nextId = 1; },
    rows: () => rows,
  };
  const photoTable = { get: vi.fn(async () => null), delete: vi.fn(async () => undefined) };
  const db = {
    transaction: async (_mode: string, _tables: unknown[], callback: () => unknown) => callback(),
  };
  return { table, photoTable, db, snapshotNext: undefined as ((snapshot: any) => void) | undefined, snapshotError: undefined as ((error: Error) => void) | undefined };
});

const mocks = vi.hoisted(() => ({
  currentUser: { uid: 'u1' } as { uid: string } | null,
  docs: [] as Array<Record<string, any>>,
  getDoc: vi.fn(),
  onSnapshot: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn((_collection: unknown, ...constraints: unknown[]) => constraints),
  collection: vi.fn(),
  doc: vi.fn(),
  where: vi.fn((...args: unknown[]) => ({ where: args })),
  limit: vi.fn((value: number) => ({ limit: value })),
  startAfter: vi.fn((value: unknown) => ({ startAfter: value })),
}));

vi.mock('./firebase', () => ({ auth: { get currentUser() { return mocks.currentUser; } }, db: {} }));
vi.mock('./localDb', () => ({ default: state.db, receiptPhotoJobsTable: state.table, receiptPhotosTable: state.photoTable }));
vi.mock('./indexedDbCoordination', () => ({
  withIndexedDbMutationLock: (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('firebase/firestore', () => ({
  collection: mocks.collection,
  doc: mocks.doc,
  getDoc: mocks.getDoc,
  onSnapshot: mocks.onSnapshot,
  getDocs: mocks.getDocs,
  limit: mocks.limit,
  query: mocks.query,
  startAfter: mocks.startAfter,
  where: mocks.where,
}));

import { reconcileReceiptPhotoIntents, subscribeToReceiptPhotoIntentChanges } from './receiptPhotoIntentReconciliation';

function cloudIntent(id: string, status: string, overrides: Record<string, unknown> = {}) {
  const createdAt = new Date('2026-12-27T00:00:00Z');
  return {
    id,
    data: () => ({
      jobId: id,
      userId: 'u1',
      photoId: 'photo-1',
      action: 'upload',
      status,
      attemptCount: status === 'pending' ? 0 : 3,
      createdAt: { toDate: () => createdAt },
      ...(status === 'completed' ? { completedAt: { toDate: () => new Date('2026-12-27T01:00:00Z') } } : {}),
      ...(status === 'blocked' ? { lastError: 'cloud failure' } : {}),
      ...overrides,
    }),
  };
}

describe('receipt photo cloud/local reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.table.reset();
    state.photoTable.get.mockResolvedValue(null);
    mocks.currentUser = { uid: 'u1' };
    mocks.docs = [];
    state.snapshotNext = undefined;
    state.snapshotError = undefined;
    mocks.onSnapshot.mockImplementation((_query: unknown, next: (snapshot: any) => void, error: (error: Error) => void) => { state.snapshotNext = next; state.snapshotError = error; return vi.fn(); });
    mocks.collection.mockReturnValue('collection-ref');
    mocks.doc.mockReturnValue('document-ref');
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'u1' }),
    });
    mocks.getDocs.mockImplementation(async () => ({ docs: mocks.docs }));
  });

  test('imports missing pending delete jobs as metadata-only local work', async () => {
    mocks.docs = [cloudIntent('pending-1', 'pending', { action: 'delete' })];
    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({
      imported: 1, markedCompleted: 0, markedBlocked: 0,
    });
    expect(state.table.rows()[0]).toMatchObject({
      jobId: 'pending-1', userId: 'u1', action: 'delete', status: 'pending', attemptCount: 0,
    });
    expect(state.table.rows()[0]).not.toHaveProperty('blob');
  });

  test('does not import an upload intent when this device has no binary blob', async () => {
    mocks.docs = [cloudIntent('remote-upload', 'pending')];
    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({
      imported: 0, skippedMissingBlob: 1,
    });
    expect(state.table.add).not.toHaveBeenCalled();
    expect(state.photoTable.get).toHaveBeenCalledWith('photo-1');
  });

  test('propagates cloud completed to a local pending job and clears stale lease fields', async () => {
    state.table.rows().push({
      id: 1, jobId: 'done-1', userId: 'u1', photoId: 'photo-1', action: 'upload',
      status: 'pending', attemptCount: 1, createdAt: new Date(),
      claimToken: 'old-token', leaseExpiresAt: new Date(), nextAttemptAt: new Date(),
      lastError: 'old error',
    });
    mocks.docs = [cloudIntent('done-1', 'completed')];

    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({ markedCompleted: 1 });
    expect(state.table.rows()[0]).toMatchObject({
      status: 'completed', attemptCount: 3, completedAt: new Date('2026-12-27T01:00:00Z'),
      claimToken: undefined, leaseExpiresAt: undefined, nextAttemptAt: undefined, lastError: undefined,
    });
  });

  test('cleans a local blob when reconciliation recovers a completed delete acknowledgement', async () => {
    state.table.rows().push({
      id: 1, jobId: 'delete-done', userId: 'u1', photoId: 'photo-1', action: 'delete',
      status: 'inFlight', attemptCount: 1, createdAt: new Date(), claimToken: 'old-token',
    });
    mocks.docs = [cloudIntent('delete-done', 'completed', { action: 'delete' })];

    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({ markedCompleted: 1 });
    expect(state.photoTable.delete).toHaveBeenCalledWith('photo-1');
    expect(state.table.rows()[0].status).toBe('completed');
  });

  test('propagates cloud blocked to local state', async () => {
    state.table.rows().push({
      id: 1, jobId: 'blocked-1', userId: 'u1', photoId: 'photo-1', action: 'upload',
      status: 'inFlight', attemptCount: 1, createdAt: new Date(), claimToken: 'local-token',
    });
    mocks.docs = [cloudIntent('blocked-1', 'blocked')];

    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({ markedBlocked: 1 });
    expect(state.table.rows()[0]).toMatchObject({
      status: 'blocked', attemptCount: 3, lastError: 'cloud failure',
      claimToken: undefined, leaseExpiresAt: undefined, nextAttemptAt: undefined,
    });
  });

  test('never downgrades a locally completed job from a stale cloud pending state', async () => {
    state.table.rows().push({
      id: 1, jobId: 'done-local', userId: 'u1', photoId: 'photo-1', action: 'upload',
      status: 'completed', attemptCount: 1, createdAt: new Date(),
    });
    mocks.docs = [cloudIntent('done-local', 'pending')];

    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({ alreadyCurrent: 1 });
    expect(state.table.rows()[0].status).toBe('completed');
  });

  test('does not import a cloud inFlight job without a local lease', async () => {
    mocks.docs = [cloudIntent('leased-cloud', 'inFlight')];
    await expect(reconcileReceiptPhotoIntents('u1')).resolves.toMatchObject({ skippedInFlight: 1 });
    expect(state.table.add).not.toHaveBeenCalled();
  });

  test('rejects mismatched local identity rather than reconciling another photo', async () => {
    state.table.rows().push({
      id: 1, jobId: 'collision', userId: 'u1', photoId: 'different-photo', action: 'upload',
      status: 'pending', attemptCount: 0, createdAt: new Date(),
    });
    mocks.docs = [cloudIntent('collision', 'completed')];
    await expect(reconcileReceiptPhotoIntents('u1')).rejects.toThrow('identity conflicts');
  });

  test('rejects account mismatch before cloud read and validates page size', async () => {
    mocks.currentUser = { uid: 'u2' };
    await expect(reconcileReceiptPhotoIntents('u1')).rejects.toThrow('matching authenticated account');
    expect(mocks.getDocs).not.toHaveBeenCalled();
    mocks.currentUser = { uid: 'u1' };
    await expect(reconcileReceiptPhotoIntents('u1', 101)).rejects.toThrow('page size');
  });

  test('returns a continuation cursor for bounded pages', async () => {
    mocks.docs = [
      cloudIntent('a', 'pending', { action: 'delete' }),
      cloudIntent('b', 'pending', { action: 'delete' }),
      cloudIntent('c', 'pending', { action: 'delete' }),
    ];
    await expect(reconcileReceiptPhotoIntents('u1', 2)).resolves.toMatchObject({
      imported: 2, hasMore: true, nextCursor: 'b',
    });
    expect(mocks.limit).toHaveBeenCalledWith(3);
  });

  test('wakes only for new actionable intents and terminal acknowledgements', () => {
    const onChange = vi.fn();
    const unsubscribe = vi.fn();
    mocks.onSnapshot.mockImplementationOnce((_query: unknown, next: (snapshot: any) => void) => {
      state.snapshotNext = next;
      return unsubscribe;
    });
    const stop = subscribeToReceiptPhotoIntentChanges('u1', onChange);
    const docSnapshot = (id: string, status: string) => ({ id, data: () => ({ status }) });
    const snapshot = (changes: Array<{ type: string; doc: ReturnType<typeof docSnapshot> }>, docs: ReturnType<typeof docSnapshot>[] = []) => ({
      docs, docChanges: () => changes,
    });
    state.snapshotNext?.(snapshot([], [docSnapshot('existing', 'pending')]));
    expect(onChange).not.toHaveBeenCalled();
    state.snapshotNext?.(snapshot([{ type: 'added', doc: docSnapshot('new', 'pending') }]));
    expect(onChange).toHaveBeenCalledTimes(1);
    state.snapshotNext?.(snapshot([{ type: 'modified', doc: docSnapshot('new', 'inFlight') }]));
    expect(onChange).toHaveBeenCalledTimes(1);
    state.snapshotNext?.(snapshot([{ type: 'modified', doc: docSnapshot('new', 'completed') }]));
    expect(onChange).toHaveBeenCalledTimes(2);
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  test('rejects cloud intent observation for a different authenticated account', () => {
    mocks.currentUser = { uid: 'u2' };
    expect(() => subscribeToReceiptPhotoIntentChanges('u1', vi.fn()))
      .toThrow('matching authenticated account');
    expect(mocks.onSnapshot).not.toHaveBeenCalled();
  });


  test('wakes on blocked transitions but not unchanged states or removals', () => {
    const onChange = vi.fn();
    const stop = subscribeToReceiptPhotoIntentChanges('u1', onChange);
    const docSnapshot = (id: string, status: string) => ({ id, data: () => ({ status }) });
    const snapshot = (changes: Array<{ type: string; doc: ReturnType<typeof docSnapshot> }>, docs: ReturnType<typeof docSnapshot>[] = []) => ({
      docs, docChanges: () => changes,
    });
    state.snapshotNext?.(snapshot([], [docSnapshot('job-1', 'pending')]));
    state.snapshotNext?.(snapshot([{ type: 'modified', doc: docSnapshot('job-1', 'pending') }]));
    expect(onChange).not.toHaveBeenCalled();
    state.snapshotNext?.(snapshot([{ type: 'modified', doc: docSnapshot('job-1', 'blocked') }]));
    expect(onChange).toHaveBeenCalledOnce();
    state.snapshotNext?.(snapshot([{ type: 'removed', doc: docSnapshot('job-1', 'blocked') }]));
    expect(onChange).toHaveBeenCalledOnce();
    stop();
  });

  test('reports listener errors only while its account remains authenticated', () => {
    const onError = vi.fn();
    const onChange = vi.fn();
    mocks.onSnapshot.mockImplementationOnce((_query: unknown, next: (snapshot: any) => void, error: (error: Error) => void) => {
      state.snapshotNext = next;
      state.snapshotError = error;
      return vi.fn();
    });
    subscribeToReceiptPhotoIntentChanges('u1', onChange, onError);
    const failure = new Error('Firestore listener unavailable');
    state.snapshotError?.(failure);
    expect(onError).toHaveBeenCalledWith(failure);

    mocks.currentUser = { uid: 'u2' };
    state.snapshotNext?.({
      docs: [],
      docChanges: () => [{ type: 'added', doc: { id: 'late', data: () => ({ status: 'pending' }) } }],
    });
    state.snapshotError?.(new Error('stale account listener'));
    expect(onChange).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });

});
