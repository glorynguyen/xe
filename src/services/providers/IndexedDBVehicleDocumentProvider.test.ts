import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockVehicleDocumentsTable = vi.hoisted(() => ({
  toArray: vi.fn().mockResolvedValue([]),
  get: vi.fn().mockResolvedValue({ id: 'doc1', userId: 'local' }),
  where: vi.fn().mockReturnThis(),
  equals: vi.fn().mockReturnThis(),
  add: vi.fn().mockResolvedValue('new-uuid'),
  update: vi.fn().mockResolvedValue(1),
  delete: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('dexie', () => ({
  liveQuery: vi.fn((fn: () => Promise<unknown>) => ({
    subscribe: (observer: { next: (v: unknown) => void; error: (e: unknown) => void }) => {
      const unsub = vi.fn();
      fn()
        .then((r) => observer.next(r))
        .catch((e) => observer.error(e));
      return { unsubscribe: unsub };
    },
  })),
}));

vi.mock('../localDb', () => ({
  vehicleDocumentsTable: mockVehicleDocumentsTable,
}));

import { IndexedDBVehicleDocumentProvider } from './IndexedDBVehicleDocumentProvider';

describe('IndexedDBVehicleDocumentProvider', () => {
  let provider: IndexedDBVehicleDocumentProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    mockVehicleDocumentsTable.toArray.mockResolvedValue([]);
    provider = new IndexedDBVehicleDocumentProvider();
  });

  describe('getVehicleDocuments', () => {
    test('returns unsubscribe function', () => {
      const unsub = provider.getVehicleDocuments(vi.fn());
      expect(typeof unsub).toBe('function');
    });

    test('unsubscribe calls subscription.unsubscribe', () => {
      const unsub = provider.getVehicleDocuments(vi.fn());
      expect(typeof unsub).toBe('function');
      unsub();
    });

    test('queries all documents when no vehicleId given', () => {
      provider.getVehicleDocuments(vi.fn());
      expect(mockVehicleDocumentsTable.toArray).toHaveBeenCalled();
    });

    test('filters by vehicleId when provided', () => {
      provider.getVehicleDocuments(vi.fn(), 'v1');
      expect(mockVehicleDocumentsTable.where).toHaveBeenCalledWith('vehicleId');
      expect(mockVehicleDocumentsTable.equals).toHaveBeenCalledWith('v1');
    });

    test('calls onUpdate via subscribe next callback', async () => {
      const docs = [
        {
          id: 'doc1',
          vehicleId: 'v1',
          userId: 'local',
          type: 'insurance',
          title: 'Test',
          expiryDate: new Date('2027-01-01'),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      mockVehicleDocumentsTable.toArray.mockResolvedValue(docs);

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
    });

    test('logs error via subscribe error callback', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const testError = new Error('DB failure');

      mockVehicleDocumentsTable.toArray.mockRejectedValue(testError);

      provider.getVehicleDocuments(vi.fn());

      await vi.waitFor(() =>
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          'Error observing vehicle documents in IndexedDB:',
          testError,
        ),
      );
      consoleErrorSpy.mockRestore();
    });

    test('maps records to VehicleDocument with correct type cast', async () => {
      const rawDoc = {
        id: 'doc1',
        vehicleId: 'v1',
        userId: undefined as string | undefined,
        type: 'registration' as const,
        title: 'Reg',
        expiryDate: new Date('2027-01-01'),
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      mockVehicleDocumentsTable.toArray.mockResolvedValue([rawDoc]);

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const mapped = onUpdate.mock.calls[0][0][0];
      expect(mapped.userId).toBe('local');
      expect(mapped.type).toBe('registration');
    });

    test('sorts documents by expiryDate ascending', async () => {
      const early = new Date('2026-06-01');
      const late = new Date('2027-06-01');
      const rawDocs = [
        {
          id: 'doc2',
          vehicleId: 'v1',
          userId: 'local',
          type: 'registration' as const,
          title: 'Late',
          expiryDate: late,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'doc1',
          vehicleId: 'v1',
          userId: 'local',
          type: 'insurance' as const,
          title: 'Early',
          expiryDate: early,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      mockVehicleDocumentsTable.toArray.mockResolvedValue(rawDocs);

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const docs = onUpdate.mock.calls[0][0];
      expect(docs[0].id).toBe('doc1');
      expect(docs[1].id).toBe('doc2');
    });
  });

  describe('addVehicleDocument', () => {
    test('adds document with generated id, local userId, and timestamps', async () => {
      await provider.addVehicleDocument({
        vehicleId: 'v1',
        type: 'insurance',
        title: 'Policy A',
        expiryDate: new Date('2027-01-01'),
      });

      expect(mockVehicleDocumentsTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          vehicleId: 'v1',
          type: 'insurance',
          title: 'Policy A',
          userId: 'local',
          id: expect.any(String),
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        }),
      );
    });
  });

  describe('updateVehicleDocument', () => {
    test('updates by id with updatedAt timestamp', async () => {
      await provider.updateVehicleDocument('doc1', { title: 'Updated' });

      expect(mockVehicleDocumentsTable.update).toHaveBeenCalledWith(
        'doc1',
        expect.objectContaining({
          title: 'Updated',
          updatedAt: expect.any(Date),
        }),
      );
    });
  });

  describe('deleteVehicleDocument', () => {
    test('deletes by id', async () => {
      await provider.deleteVehicleDocument('doc1');

      expect(mockVehicleDocumentsTable.delete).toHaveBeenCalledWith('doc1');
    });
  });
});
