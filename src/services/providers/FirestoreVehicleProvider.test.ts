import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockAddDoc = vi.hoisted(() => vi.fn().mockResolvedValue({ id: 'new-doc-id' }));
const mockTransactionUpdate = vi.hoisted(() => vi.fn());
const mockRunTransaction = vi.hoisted(() =>
  vi.fn(async (_firestore: unknown, callback: (transaction: unknown) => unknown) =>
    callback({
      get: mockGetDoc,
      update: mockTransactionUpdate,
    }),
  ),
);
const mockDeleteDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockDoc = vi.hoisted(() => vi.fn().mockReturnValue({ id: 'doc-ref' }));
const mockCollection = vi.hoisted(() => vi.fn().mockReturnValue('collection-ref'));
const mockQuery = vi.hoisted(() => vi.fn().mockReturnValue('query-ref'));
const mockWhere = vi.hoisted(() => vi.fn().mockReturnValue('where-constraint'));
const mockOrderBy = vi.hoisted(() => vi.fn().mockReturnValue('orderBy-constraint'));
const mockGetDoc = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ userId: 'user123' }) }),
);
const mockGetDocs = vi.hoisted(() => vi.fn().mockResolvedValue({ docs: [] }));
const mockBatchDelete = vi.hoisted(() => vi.fn());
const mockBatchCommit = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockWriteBatch = vi.hoisted(() =>
  vi.fn(() => ({ delete: mockBatchDelete, commit: mockBatchCommit })),
);

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  runTransaction: (firestore: unknown, callback: (transaction: unknown) => unknown) =>
    mockRunTransaction(firestore, callback),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  orderBy: (...args: unknown[]) => mockOrderBy(...args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  writeBatch: () => mockWriteBatch(),
  Timestamp: {
    now: () => ({ seconds: 1000, nanoseconds: 0 }),
    fromDate: (d: Date) => ({ seconds: d.getTime() / 1000, nanoseconds: 0 }),
  },
}));

vi.mock('../firebase', () => ({
  db: {},
}));

vi.mock('../../utils/cleanData', () => ({
  cleanData: (data: unknown) => data,
}));

import { FirestoreVehicleProvider } from './FirestoreVehicleProvider';

describe('FirestoreVehicleProvider', () => {
  let provider: FirestoreVehicleProvider;

  beforeEach(() => {
    vi.clearAllMocks();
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
    test('updates document in vehicles collection', async () => {
      await provider.updateVehicle('v1', { nickname: 'Updated Car' });

      expect(mockDoc).toHaveBeenCalled();
      expect(mockRunTransaction).toHaveBeenCalled();
      expect(mockTransactionUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          nickname: 'Updated Car',
          revision: 1,
        }),
      );
    });
  });

  describe('deleteVehicle', () => {
    test('deletes dependent records before the owned vehicle', async () => {
      await provider.deleteVehicle('v1');
      expect(mockGetDoc).toHaveBeenCalledTimes(2);
      expect(mockGetDocs).toHaveBeenCalledTimes(6);
      expect(mockDeleteDoc).toHaveBeenCalledWith(expect.anything());
    });

    test('also deletes dependent records with legacy numeric vehicle IDs', async () => {
      await provider.deleteVehicle('123');

      expect(mockGetDocs).toHaveBeenCalledTimes(12);
      expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', '123');
      expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 123);
    });

    test('refuses to delete a vehicle owned by another account', async () => {
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ userId: 'other-user' }),
      });
      await expect(provider.deleteVehicle('v1')).rejects.toThrow('You do not have permission');
      expect(mockGetDocs).not.toHaveBeenCalled();
      expect(mockDeleteDoc).not.toHaveBeenCalled();
    });
  });
});
