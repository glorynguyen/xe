import { beforeEach, describe, expect, test, vi } from 'vitest';

const {
  mockOnSnapshot,
  mockAddDoc,
  mockTransactionUpdate,
  mockRunTransaction,
  mockDoc,
  mockCollection,
  mockQuery,
  mockWhere,
  mockOrderBy,
  mockGetDoc,
  mockGetDocs,
  mockBatchDelete,
  mockBatchCommit,
  mockWriteBatch,
  mockServerTimestamp,
} = vi.hoisted(() => {
  const getDoc = vi.fn();
  const transactionUpdate = vi.fn();
  return {
    mockOnSnapshot: vi.fn(),
    mockAddDoc: vi.fn().mockResolvedValue({ id: 'new-doc-id' }),
    mockTransactionUpdate: transactionUpdate,
    mockRunTransaction: vi.fn(async (_firestore: unknown, callback: (transaction: unknown) => unknown) =>
      callback({ get: getDoc, update: transactionUpdate }),
    ),
    mockDoc: vi.fn().mockReturnValue({ id: 'doc-ref' }),
    mockCollection: vi.fn().mockReturnValue('collection-ref'),
    mockQuery: vi.fn().mockReturnValue('query-ref'),
    mockWhere: vi.fn().mockReturnValue('where-constraint'),
    mockOrderBy: vi.fn().mockReturnValue('orderBy-constraint'),
    mockGetDoc: getDoc,
    mockGetDocs: vi.fn().mockResolvedValue({ docs: [] }),
    mockBatchDelete: vi.fn(),
    mockBatchCommit: vi.fn().mockResolvedValue(undefined),
    mockWriteBatch: vi.fn(() => ({
      delete: (ref: unknown) => mockBatchDelete(ref),
      commit: () => mockBatchCommit(),
    })),
    mockServerTimestamp: vi.fn().mockReturnValue('server-timestamp'),
  };
});

vi.mock('firebase/firestore', () => ({
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  collection: (...args: unknown[]) => mockCollection(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  limit: (value: number) => ({ limit: value }),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  orderBy: (...args: unknown[]) => mockOrderBy(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  runTransaction: (firestore: unknown, callback: (transaction: unknown) => unknown) =>
    mockRunTransaction(firestore, callback),
  serverTimestamp: () => mockServerTimestamp(),
  Timestamp: {
    now: () => ({ seconds: 1000, nanoseconds: 0 }),
    fromDate: (date: Date) => ({ seconds: date.getTime() / 1000, nanoseconds: 0 }),
  },
  where: (...args: unknown[]) => mockWhere(...args),
  writeBatch: () => mockWriteBatch(),
}));

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('../../utils/cleanData', () => ({ cleanData: (data: unknown) => data }));

const mockMaterializeVehicleSnapshot = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    inserted: 0,
    updated: 0,
    skippedPending: 0,
    skippedStale: 0,
    skippedUnmapped: 0,
    ignoredDeleting: 0,
  }),
);
vi.mock('../vehicleSnapshotReconciliation', () => ({
  materializeVehicleSnapshot: (...args: unknown[]) => mockMaterializeVehicleSnapshot(...args),
}));

import { FirestoreVehicleProvider } from './FirestoreVehicleProvider';

describe('FirestoreVehicleProvider', () => {
  let provider: FirestoreVehicleProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: () => 'delete-operation-1' });
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'user123', revision: 3, lifecycle: 'active' }),
    });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockMaterializeVehicleSnapshot.mockClear();
    provider = new FirestoreVehicleProvider('user123');
  });

  test('requires an account ID', () => {
    expect(() => new FirestoreVehicleProvider('')).toThrow(
      'FirestoreVehicleProvider requires a user ID.',
    );
  });

  test('subscribes to owned Vehicles and returns the unsubscribe function', () => {
    const unsubscribe = vi.fn();
    mockOnSnapshot.mockReturnValue(unsubscribe);

    expect(provider.getVehicles(vi.fn())).toBe(unsubscribe);
    expect(mockOnSnapshot).toHaveBeenCalled();
  });

  test('maps active Vehicles and hides tombstones from normal reads', () => {
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [
          {
            id: 'active-v1',
            data: () => ({
              userId: 'user123',
              lifecycle: 'active',
              createdAt: { toDate: () => new Date('2024-01-01') },
              updatedAt: { toDate: () => new Date('2024-01-02') },
            }),
          },
          {
            id: 'deleting-v2',
            data: () => ({
              userId: 'user123',
              lifecycle: 'deleting',
              deleteOperationId: 'existing-delete-operation',
              createdAt: { toDate: () => new Date('2024-01-01') },
              updatedAt: { toDate: () => new Date('2024-01-02') },
            }),
          },
        ],
      });
      return vi.fn();
    });

    const onUpdate = vi.fn();
    provider.getVehicles(onUpdate);

    expect(onUpdate).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'active-v1', lifecycle: 'active' }),
    ]);
    expect(mockRunTransaction).toHaveBeenCalled();
    expect(mockMaterializeVehicleSnapshot).toHaveBeenCalledWith(
      'user123',
      expect.arrayContaining([
        expect.objectContaining({ id: 'active-v1', data: expect.objectContaining({ userId: 'user123' }) }),
        expect.objectContaining({ id: 'deleting-v2', data: expect.objectContaining({ lifecycle: 'deleting' }) }),
      ]),
    );
  });

  test('ignores cache-only snapshots until a complete server snapshot is available', () => {
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({ metadata: { fromCache: true }, docs: [] });
      return vi.fn();
    });

    const onUpdate = vi.fn();
    provider.getVehicles(onUpdate);

    expect(onUpdate).not.toHaveBeenCalled();
    expect(mockMaterializeVehicleSnapshot).not.toHaveBeenCalled();
  });

  test('creates Vehicles with the initial revision and active lifecycle', async () => {
    await provider.addVehicle({ nickname: 'Test Car', model: 'Honda Civic', year: 2022 });

    expect(mockAddDoc).toHaveBeenCalledWith(
      'collection-ref',
      expect.objectContaining({
        nickname: 'Test Car',
        model: 'Honda Civic',
        year: 2022,
        userId: 'user123',
        revision: 1,
        lifecycle: 'active',
      }),
    );
  });

  test('updates Vehicles through the revision transaction', async () => {
    await provider.updateVehicle('v1', { nickname: 'Updated Car' });

    expect(mockRunTransaction).toHaveBeenCalled();
    expect(mockTransactionUpdate).toHaveBeenCalledWith(
      { id: 'doc-ref' },
      expect.objectContaining({ nickname: 'Updated Car', revision: 4 }),
    );
  });

  test('marks the parent deleting, drains children, and keeps the tombstone', async () => {
    await provider.deleteVehicle('v1');

    expect(mockRunTransaction).toHaveBeenCalled();
    expect(mockTransactionUpdate).toHaveBeenCalledWith(
      { id: 'doc-ref' },
      expect.objectContaining({
        lifecycle: 'deleting',
        deleteOperationId: 'delete-operation-1',
        deleteRequestedAt: 'server-timestamp',
        revision: 4,
      }),
    );
    expect(mockGetDocs).toHaveBeenCalledTimes(6);
    expect(mockBatchDelete).not.toHaveBeenCalled();
  });

  test('resumes a pre-existing tombstone without changing its operation ID or revision', async () => {
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        userId: 'user123',
        revision: 4,
        lifecycle: 'deleting',
        deleteOperationId: 'durable-operation-id',
      }),
    });

    await provider.deleteVehicle('v1');

    expect(mockTransactionUpdate).not.toHaveBeenCalled();
    expect(mockGetDocs).toHaveBeenCalledTimes(6);
  });

  test('drains more than 450 children in bounded batches and re-queries', async () => {
    const children = Array.from({ length: 451 }, (_, index) => ({
      id: `child-${index}`,
      ref: `child-ref-${index}`,
    }));
    mockGetDocs.mockImplementationOnce(async () => ({ docs: children }));

    await provider.deleteVehicle('v1');

    expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    expect(mockBatchDelete).toHaveBeenCalledTimes(451);
    expect(mockGetDocs).toHaveBeenCalledTimes(7);
  });

  test('drains both string and numeric legacy Vehicle IDs only for canonical numeric IDs', async () => {
    await provider.deleteVehicle('123');
    expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', '123');
    expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 123);

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'user123', revision: 3, lifecycle: 'active' }),
    });
    mockGetDocs.mockResolvedValue({ docs: [] });
    await provider.deleteVehicle('123.0');
    expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', '123.0');
    expect(mockWhere).not.toHaveBeenCalledWith('vehicleId', '==', 123);
  });

  test('does not mutate a missing or foreign-owned parent', async () => {
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    await provider.deleteVehicle('missing');
    expect(mockGetDocs).not.toHaveBeenCalled();

    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ userId: 'other-user', revision: 1, lifecycle: 'active' }),
    });
    await expect(provider.deleteVehicle('foreign')).rejects.toThrow('permission');
    expect(mockGetDocs).not.toHaveBeenCalled();
  });
});
