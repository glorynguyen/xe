import { describe, test, expect, vi, beforeEach } from 'vitest';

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
  mockReserveVehicleDelete,
  mockFinalizeVehicleDelete,
} = vi.hoisted(() => {
  const getDoc = vi.fn().mockResolvedValue({
    exists: () => true,
    data: () => ({ userId: 'user123', revision: 3 }),
  });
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
    mockWriteBatch: vi.fn(() => ({ delete: vi.fn((ref: unknown) => mockBatchDelete(ref)), commit: () => mockBatchCommit() })),
    mockReserveVehicleDelete: vi.fn().mockResolvedValue({ data: { status: 'reserved' } }),
    mockFinalizeVehicleDelete: vi.fn().mockResolvedValue({ data: { status: 'completed' } }),
  };
});

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  runTransaction: (firestore: unknown, callback: (transaction: unknown) => unknown) =>
    mockRunTransaction(firestore, callback),
  doc: (...args: unknown[]) => mockDoc(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  orderBy: (...args: unknown[]) => mockOrderBy(...args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  writeBatch: () => mockWriteBatch(),
  limit: (value: number) => ({ limit: value }),
  Timestamp: {
    now: () => ({ seconds: 1000, nanoseconds: 0 }),
    fromDate: (d: Date) => ({ seconds: d.getTime() / 1000, nanoseconds: 0 }),
  },
}));

vi.mock('firebase/functions', () => ({
  httpsCallable: (_functions: unknown, name: string) =>
    name === 'reserveVehicleDelete' ? mockReserveVehicleDelete : mockFinalizeVehicleDelete,
}));

vi.mock('../firebase', () => ({
  db: {},
  functions: {},
}));

vi.mock('../../utils/cleanData', () => ({
  cleanData: (data: unknown) => data,
}));

import { FirestoreVehicleProvider } from './FirestoreVehicleProvider';

describe('FirestoreVehicleProvider', () => {
  let provider: FirestoreVehicleProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userId: 'user123', revision: 3 }),
    });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockReserveVehicleDelete.mockResolvedValue({ data: { status: 'reserved' } });
    mockFinalizeVehicleDelete.mockResolvedValue({ data: { status: 'completed' } });
    provider = new FirestoreVehicleProvider('user123');
  });

  test('throws error if no userId provided', () => {
    expect(() => new FirestoreVehicleProvider('')).toThrow(
      'FirestoreVehicleProvider requires a user ID.',
    );
  });

  describe('getVehicles', () => {
    test('sets up onSnapshot listener and returns unsubscribe', () => {
      const mockUnsub = vi.fn();
      mockOnSnapshot.mockReturnValue(mockUnsub);

      const onUpdate = vi.fn();
      const unsub = provider.getVehicles(onUpdate);

      expect(mockOnSnapshot).toHaveBeenCalled();
      expect(unsub).toBe(mockUnsub);
    });

    test('maps snapshot docs to Vehicle objects', () => {
      mockOnSnapshot.mockImplementation((_q, callback) => {
        callback({
          docs: [
            {
              id: 'v1',
              data: () => ({
                nickname: 'My Car',
                model: 'Toyota',
                userId: 'user123',
                revision: 4,
                createdAt: { toDate: () => new Date('2024-01-01') },
                updatedAt: { toDate: () => new Date('2024-01-02') },
                currentOdometer: 15000,
                currentOdometerUpdatedAt: { toDate: () => new Date('2024-01-03T10:00:00.000Z') },
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getVehicles(onUpdate);

      expect(onUpdate).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'v1',
          nickname: 'My Car',
          model: 'Toyota',
          revision: 4,
          currentOdometer: 15000,
          currentOdometerUpdatedAt: new Date('2024-01-03T10:00:00.000Z'),
        }),
      ]);
    });
  });

  describe('addVehicle', () => {
    test('adds document to vehicles collection', async () => {
      await provider.addVehicle({
        nickname: 'Test Car',
        model: 'Honda Civic',
        year: 2022,
      });

      expect(mockAddDoc).toHaveBeenCalledWith(
        'collection-ref',
        expect.objectContaining({
          nickname: 'Test Car',
          model: 'Honda Civic',
          year: 2022,
          userId: 'user123',
          revision: 1,
        }),
      );
    });
  });

  describe('updateVehicle', () => {
    test('updates document in collection through revision transaction', async () => {
      await provider.updateVehicle('v1', { nickname: 'Updated Car' });

      expect(mockDoc).toHaveBeenCalled();
      expect(mockRunTransaction).toHaveBeenCalled();
      expect(mockTransactionUpdate).toHaveBeenCalledWith(
        { id: 'doc-ref' },
        expect.objectContaining({
          nickname: 'Updated Car',
          revision: 4,
          updatedAt: expect.anything(),
        }),
      );
    });
  });

  describe('deleteVehicle', () => {
    test('reserves, drains children, and finalizes through authenticated callables', async () => {
      await provider.deleteVehicle('v1');

      expect(mockGetDoc).toHaveBeenCalledTimes(1);
      expect(mockReserveVehicleDelete).toHaveBeenCalledWith(
        expect.objectContaining({ vehicleId: 'v1', baseRevision: 3 }),
      );
      expect(mockGetDocs).toHaveBeenCalledTimes(6);
      expect(mockFinalizeVehicleDelete).toHaveBeenCalledWith(
        expect.objectContaining({ vehicleId: 'v1' }),
      );
      expect(localStorage.length).toBe(0);
    });

    test('drains more than 450 children using bounded batches and a fresh query', async () => {
      const childDocuments = Array.from({ length: 451 }, (_, index) => ({
        id: `child-${index}`,
        ref: `child-ref-${index}`,
      }));
      mockGetDocs.mockImplementationOnce(async () => ({ docs: childDocuments }));

      await provider.deleteVehicle('v1');

      expect(mockBatchCommit).toHaveBeenCalledTimes(2);
      expect(mockBatchDelete).toHaveBeenCalledTimes(451);
      // Six initial collection queries plus a fresh query after draining the first collection.
      expect(mockGetDocs).toHaveBeenCalledTimes(7);
      expect(mockFinalizeVehicleDelete).toHaveBeenCalledTimes(1);
    });

    test('also drains dependent records with legacy numeric Vehicle IDs', async () => {
      await provider.deleteVehicle('123');

      expect(mockGetDocs).toHaveBeenCalledTimes(12);
      expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', '123');
      expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 123);
    });

    test('does not query numeric legacy IDs for non-canonical Vehicle IDs', async () => {
      await provider.deleteVehicle('123.0');

      expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', '123.0');
      expect(mockWhere).not.toHaveBeenCalledWith('vehicleId', '==', 123);
      expect(mockGetDocs).toHaveBeenCalledTimes(6);
    });

    test('treats a matching server receipt as an already-completed delete', async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false, data: () => undefined });
      mockReserveVehicleDelete.mockResolvedValueOnce({ data: { status: 'already_completed' } });

      await provider.deleteVehicle('missing-vehicle');

      expect(mockReserveVehicleDelete).toHaveBeenCalledWith(
        expect.objectContaining({ vehicleId: 'missing-vehicle', baseRevision: 0 }),
      );
      expect(mockGetDocs).not.toHaveBeenCalled();
      expect(mockFinalizeVehicleDelete).not.toHaveBeenCalled();
      expect(localStorage.length).toBe(0);
    });

    test('reuses the same operation ID after an interrupted finalization', async () => {
      mockFinalizeVehicleDelete
        .mockRejectedValueOnce(new Error('temporary network failure'))
        .mockResolvedValueOnce({ data: { status: 'completed' } });

      await expect(provider.deleteVehicle('v1')).rejects.toThrow('temporary network failure');
      const key = 'vehicle-delete-operation:user123:v1';
      const firstOperationId = localStorage.getItem(key);
      expect(firstOperationId).toBeTruthy();

      mockReserveVehicleDelete.mockResolvedValueOnce({ data: { status: 'already_reserved' } });
      await provider.deleteVehicle('v1');

      expect(mockReserveVehicleDelete).toHaveBeenLastCalledWith(
        expect.objectContaining({ operationId: firstOperationId }),
      );
      expect(localStorage.getItem(key)).toBeNull();
    });

    test('refuses to delete a vehicle owned by another account', async () => {
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ userId: 'other-user', revision: 3 }),
      });
      await expect(provider.deleteVehicle('v1')).rejects.toThrow('You do not have permission');
      expect(mockReserveVehicleDelete).not.toHaveBeenCalled();
      expect(mockGetDocs).not.toHaveBeenCalled();
      expect(mockFinalizeVehicleDelete).not.toHaveBeenCalled();
    });

    test('does not finalize while a child drain batch fails', async () => {
      mockGetDocs.mockRejectedValueOnce(new Error('permission denied'));

      await expect(provider.deleteVehicle('v1')).rejects.toThrow('permission denied');
      expect(mockFinalizeVehicleDelete).not.toHaveBeenCalled();
      expect(localStorage.getItem('vehicle-delete-operation:user123:v1')).toBeTruthy();
    });
  });
});
