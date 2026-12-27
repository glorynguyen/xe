import { beforeEach, describe, expect, test, vi } from 'vitest';

const {
  mockGet,
  mockUpdate,
  mockRunTransaction,
  mockGetDocs,
  mockWhere,
  mockCollection,
  mockQuery,
  mockLimit,
  mockDoc,
  mockServerTimestamp,
  mockBatchDelete,
  mockBatchCommit,
  mockWriteBatch,
} = vi.hoisted(() => {
  const get = vi.fn();
  const update = vi.fn();
  return {
    mockGet: get,
    mockUpdate: update,
    mockRunTransaction: vi.fn(async (_firestore: unknown, callback: (transaction: unknown) => unknown) =>
      callback({ get, update }),
    ),
    mockGetDocs: vi.fn().mockResolvedValue({ docs: [] }),
    mockWhere: vi.fn((...args: unknown[]) => args),
    mockCollection: vi.fn((...args: unknown[]) => args),
    mockQuery: vi.fn((...args: unknown[]) => args),
    mockLimit: vi.fn((value: number) => value),
    mockDoc: vi.fn((...args: unknown[]) => args),
    mockServerTimestamp: vi.fn(() => 'server-timestamp'),
    mockBatchDelete: vi.fn(),
    mockBatchCommit: vi.fn().mockResolvedValue(undefined),
    mockWriteBatch: vi.fn(() => ({
      delete: (ref: unknown) => mockBatchDelete(ref),
      commit: () => mockBatchCommit(),
    })),
  };
});

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  limit: (value: number) => mockLimit(value),
  query: (...args: unknown[]) => mockQuery(...args),
  runTransaction: (firestore: unknown, callback: (transaction: unknown) => unknown) =>
    mockRunTransaction(firestore, callback),
  serverTimestamp: () => mockServerTimestamp(),
  where: (...args: unknown[]) => mockWhere(...args),
  writeBatch: () => mockWriteBatch(),
}));

import { deliverVehicleDelete } from './vehicleDeleteOutboxAdapter';

const operation = {
  operationId: 'persisted-delete-operation',
  userId: 'account-1',
  entityType: 'vehicle' as const,
  remoteId: 'remote-vehicle-1',
  operationType: 'delete' as const,
  payload: null,
  baseRevision: 4,
};

describe('deliverVehicleDelete', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'account-1', lifecycle: 'active', revision: 4 }),
    });
    mockGetDocs.mockResolvedValue({ docs: [] });
  });

  test('reserves the tombstone with the persisted operation ID and drains all child collections', async () => {
    await expect(deliverVehicleDelete({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 5,
      alreadyApplied: false,
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      [{}, 'vehicles', 'remote-vehicle-1'],
      expect.objectContaining({
        lifecycle: 'deleting',
        deleteOperationId: 'persisted-delete-operation',
        deleteRequestedAt: 'server-timestamp',
        revision: 5,
      }),
    );
    expect(mockGetDocs).toHaveBeenCalledTimes(6);
    expect(mockWhere).toHaveBeenCalledWith('userId', '==', 'account-1');
    expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 'remote-vehicle-1');
  });

  test('resumes the same tombstone without changing its operation ID or revision', async () => {
    mockGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        userId: 'account-1',
        lifecycle: 'deleting',
        deleteOperationId: 'persisted-delete-operation',
        revision: 5,
      }),
    });

    await expect(deliverVehicleDelete({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 5,
      alreadyApplied: true,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockGetDocs).toHaveBeenCalledTimes(6);
  });

  test('acknowledges a duplicate delete after another device reserved the tombstone and drains children', async () => {
    mockGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        userId: 'account-1',
        lifecycle: 'deleting',
        deleteOperationId: 'another-operation',
        revision: 5,
      }),
    });

    await expect(deliverVehicleDelete({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 5,
      alreadyApplied: true,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockGetDocs).toHaveBeenCalledTimes(6);
  });

  test('rejects stale base revisions before reserving deletion', async () => {
    mockGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ userId: 'account-1', lifecycle: 'active', revision: 5 }),
    });

    await expect(deliverVehicleDelete({} as never, operation)).rejects.toThrow(
      'Vehicle revision conflict',
    );
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  test('does not acknowledge a missing remote Vehicle', async () => {
    mockGet.mockResolvedValueOnce({ exists: () => false });

    await expect(deliverVehicleDelete({} as never, operation)).rejects.toThrow(
      'Remote Vehicle is missing',
    );
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  test('drains legacy numeric child references in bounded batches', async () => {
    const children = Array.from({ length: 451 }, (_, index) => ({
      id: `legacy-child-${index}`,
      ref: `child-ref-${index}`,
    }));
    mockGetDocs.mockImplementationOnce(async () => ({ docs: children }));

    await deliverVehicleDelete({} as never, { ...operation, remoteId: '123' });

    expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', '123');
    expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 123);
    expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    expect(mockBatchDelete).toHaveBeenCalledTimes(451);
    expect(mockGetDocs).toHaveBeenCalledTimes(14);
  });

  test('rejects malformed delete intents before remote access', async () => {
    await expect(
      deliverVehicleDelete({} as never, { ...operation, payload: {} }),
    ).rejects.toThrow('payload must be null');
    await expect(
      deliverVehicleDelete({} as never, { ...operation, baseRevision: undefined }),
    ).rejects.toThrow('valid persisted base revision');
    expect(mockRunTransaction).not.toHaveBeenCalled();
  });
});
