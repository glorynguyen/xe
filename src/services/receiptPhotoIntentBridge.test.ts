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
    reset: () => { rows = []; nextId = 1; },
    rows: () => rows,
  };
  const db = {
    transaction: async (_mode: string, _tables: unknown[], callback: () => unknown) => callback(),
  };
  return { table, db };
});

const mocks = vi.hoisted(() => ({
  currentUser: { uid: 'u1' } as { uid: string } | null,
  docs: [] as Array<Record<string, any>>,
  cursor: null as Record<string, any> | null,
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn((_collection: unknown, ...constraints: unknown[]) => constraints),
  collection: vi.fn(),
  doc: vi.fn(),
  where: vi.fn((...args: unknown[]) => ({ where: args })),
  orderBy: vi.fn((...args: unknown[]) => ({ orderBy: args })),
  documentId: vi.fn(() => '__name__'),
  limit: vi.fn((value: number) => ({ limit: value })),
  startAfter: vi.fn((value: unknown) => ({ startAfter: value })),
}));

vi.mock('./firebase', () => ({ auth: { get currentUser() { return mocks.currentUser; } }, db: {} }));
vi.mock('./localDb', () => ({ default: state.db, receiptPhotoJobsTable: state.table }));
vi.mock('./indexedDbCoordination', () => ({
  withIndexedDbMutationLock: (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('firebase/firestore', () => ({
  collection: mocks.collection,
  doc: mocks.doc,
  documentId: mocks.documentId,
  getDoc: mocks.getDoc,
  getDocs: mocks.getDocs,
  limit: mocks.limit,
  orderBy: mocks.orderBy,
  query: mocks.query,
  startAfter: mocks.startAfter,
  where: mocks.where,
}));

import { importPendingReceiptPhotoIntents } from './receiptPhotoIntentBridge';

function cloudIntent(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    data: () => ({
      jobId: id,
      userId: 'u1',
      photoId: 'photo-1',
      action: 'upload',
      status: 'pending',
      attemptCount: 0,
      operationId: 'operation-1',
      recordRevision: 2,
      createdAt: { toDate: () => new Date('2026-12-27T00:00:00Z') },
      ...overrides,
    }),
  };
}

describe('Firestore receipt photo intent bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.table.reset();
    mocks.currentUser = { uid: 'u1' };
    mocks.docs = [];
    mocks.cursor = null;
    mocks.collection.mockReturnValue('collection-ref');
    mocks.doc.mockReturnValue('document-ref');
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'u1' }),
    });
    mocks.getDocs.mockImplementation(async () => ({ docs: mocks.docs }));
  });

  test('imports pending intents as metadata-only local jobs', async () => {
    mocks.docs = [cloudIntent('cloud-job-1')];
    const now = new Date('2026-12-27T01:00:00Z');

    await expect(importPendingReceiptPhotoIntents('u1', 50, undefined, now)).resolves.toMatchObject({
      imported: 1,
      alreadyPresent: 0,
      skippedInvalid: 0,
      hasMore: false,
    });
    expect(state.table.add).toHaveBeenCalledWith({
      jobId: 'cloud-job-1',
      userId: 'u1',
      photoId: 'photo-1',
      action: 'upload',
      status: 'pending',
      attemptCount: 0,
      createdAt: new Date('2026-12-27T00:00:00Z'),
      nextAttemptAt: now,
    });
    expect(state.table.rows()[0]).not.toHaveProperty('blob');
  });

  test('is idempotent and preserves completed local work on repeated imports', async () => {
    state.table.rows().push({
      id: 1, jobId: 'cloud-job-1', userId: 'u1', photoId: 'photo-1',
      action: 'upload', status: 'completed', attemptCount: 1, createdAt: new Date(),
    });
    mocks.docs = [cloudIntent('cloud-job-1')];

    await expect(importPendingReceiptPhotoIntents('u1')).resolves.toMatchObject({
      imported: 0, alreadyPresent: 1,
    });
    expect(state.table.rows()[0].status).toBe('completed');
    expect(state.table.add).not.toHaveBeenCalled();
  });

  test('skips malformed intents without creating local work', async () => {
    mocks.docs = [
      cloudIntent('bad-job', { photoId: '../invalid' }),
      cloudIntent('good-job', { action: 'delete' }),
    ];

    await expect(importPendingReceiptPhotoIntents('u1')).resolves.toMatchObject({
      imported: 1, skippedInvalid: 1,
    });
  });

  test('rejects an account mismatch before reading cloud data', async () => {
    mocks.currentUser = { uid: 'u2' };
    await expect(importPendingReceiptPhotoIntents('u1')).rejects.toThrow('matching authenticated account');
    expect(mocks.getDocs).not.toHaveBeenCalled();
  });

  test('validates cursor ownership and page size', async () => {
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'u2' }),
    });
    await expect(importPendingReceiptPhotoIntents('u1', 10, 'foreign-cursor')).rejects.toThrow('cursor is invalid');
    await expect(importPendingReceiptPhotoIntents('u1', 101)).rejects.toThrow('page size');
    expect(mocks.getDocs).not.toHaveBeenCalled();
  });

  test('returns a stable continuation cursor for bounded pages', async () => {
    mocks.docs = [cloudIntent('a'), cloudIntent('b'), cloudIntent('c')];

    await expect(importPendingReceiptPhotoIntents('u1', 2)).resolves.toMatchObject({
      imported: 2, hasMore: true, nextCursor: 'b',
    });
    expect(mocks.limit).toHaveBeenCalledWith(3);
  });

  test('rejects a local job identity collision owned by another account', async () => {
    state.table.rows().push({
      id: 1, jobId: 'cloud-job-1', userId: 'u2', photoId: 'photo-1',
      action: 'upload', status: 'pending', attemptCount: 0, createdAt: new Date(),
    });
    mocks.docs = [cloudIntent('cloud-job-1')];

    await expect(importPendingReceiptPhotoIntents('u1')).rejects.toThrow('conflicts with another local account');
  });
});
