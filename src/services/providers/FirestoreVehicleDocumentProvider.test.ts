import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockSetDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockUpdateDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockDeleteDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockDoc = vi.hoisted(() => vi.fn().mockReturnValue({ id: 'doc-ref' }));
const mockCollection = vi.hoisted(() => vi.fn().mockReturnValue('collection-ref'));
const mockQuery = vi.hoisted(() => vi.fn().mockReturnValue('query-ref'));
const mockWhere = vi.hoisted(() => vi.fn().mockReturnValue('where-constraint'));

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  QueryConstraint: class {},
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

import { FirestoreVehicleDocumentProvider } from './FirestoreVehicleDocumentProvider';
import { syncIdentityMapTable } from '../localDb';

describe('FirestoreVehicleDocumentProvider', () => {
  let provider: FirestoreVehicleDocumentProvider;

  beforeEach(async () => {
    vi.clearAllMocks();
    await syncIdentityMapTable.clear();
    await syncIdentityMapTable.add({
      userId: 'user123', entityType: 'vehicle', localId: '1', remoteId: 'v1',
      createdAt: new Date(), updatedAt: new Date(),
    });
    provider = new FirestoreVehicleDocumentProvider('user123');
  });

  test('throws error if no userId provided', () => {
    expect(() => new FirestoreVehicleDocumentProvider('')).toThrow(
      'FirestoreVehicleDocumentProvider requires a user ID.',
    );
  });

  describe('getVehicleDocuments', () => {
    test('sets up onSnapshot listener and returns unsubscribe', async () => {
      const mockUnsub = vi.fn();
      mockOnSnapshot.mockReturnValue(mockUnsub);

      const unsub = provider.getVehicleDocuments(vi.fn());

      await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
      expect(typeof unsub).toBe('function');
      unsub();
    });

    test('applies userId filter always', async () => {
      mockOnSnapshot.mockReturnValue(vi.fn());

      provider.getVehicleDocuments(vi.fn());

      await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
      expect(mockWhere).toHaveBeenCalledWith('userId', '==', 'user123');
    });

    test('applies vehicleId filter when provided', async () => {
      mockOnSnapshot.mockReturnValue(vi.fn());

      provider.getVehicleDocuments(vi.fn(), 'v1');

      await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
      expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 'v1');
    });

    test('does not apply vehicleId filter when not provided', async () => {
      mockOnSnapshot.mockReturnValue(vi.fn());

      provider.getVehicleDocuments(vi.fn());

      await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
      const vehicleIdCalls = (mockWhere as ReturnType<typeof vi.fn>).mock.calls.filter(
        (call) => call[0] === 'vehicleId',
      );
      expect(vehicleIdCalls).toHaveLength(0);
    });

    test('maps snapshot docs to VehicleDocument objects with dates', async () => {
      const expiryDate = new Date('2027-01-01');
      const issueDate = new Date('2026-01-01');
      const createdAt = new Date('2026-01-01');
      const updatedAt = new Date('2026-02-01');

      mockOnSnapshot.mockImplementation((_q, callback) => {
        callback({
          docs: [
            {
              id: 'doc1',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'insurance',
                title: 'My Insurance',
                expiryDate: { toDate: () => expiryDate },
                issueDate: { toDate: () => issueDate },
                createdAt: { toDate: () => createdAt },
                updatedAt: { toDate: () => updatedAt },
                receiptPhotos: [],
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      expect(onUpdate).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'doc1',
          vehicleId: '1',
          type: 'insurance',
          title: 'My Insurance',
          expiryDate,
          issueDate,
        }),
      ]);
    });

    test('hides soft-deleted Vehicle Document tombstones from subscribers', async () => {
      mockOnSnapshot.mockImplementation((_q, callback) => {
        callback({
          docs: [
            {
              id: 'visible-document',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'insurance',
                title: 'Visible policy',
                expiryDate: { toDate: () => new Date('2027-01-01') },
                createdAt: { toDate: () => new Date('2026-01-01') },
                updatedAt: { toDate: () => new Date('2026-01-01') },
              }),
            },
            {
              id: 'deleted-document',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'insurance',
                title: 'Deleted policy',
                isDeleted: true,
                expiryDate: { toDate: () => new Date('2027-01-01') },
                createdAt: { toDate: () => new Date('2026-01-01') },
                updatedAt: { toDate: () => new Date('2026-01-01') },
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      expect(onUpdate).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'visible-document', title: 'Visible policy' }),
      ]);
    });

    test('uses fallback new Date() when expiryDate missing', async () => {
      mockOnSnapshot.mockImplementation((_q, callback) => {
        callback({
          docs: [
            {
              id: 'doc1',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'registration',
                title: 'Reg',
                expiryDate: null,
                createdAt: null,
                updatedAt: null,
                receiptPhotos: [],
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const docs = onUpdate.mock.calls[0][0];
      expect(docs[0].expiryDate).toBeInstanceOf(Date);
    });

    test('sorts returned docs by expiryDate ascending', async () => {
      const early = new Date('2026-06-01');
      const late = new Date('2027-06-01');

      mockOnSnapshot.mockImplementation((_q, callback) => {
        callback({
          docs: [
            {
              id: 'doc2',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'registration',
                title: 'Late',
                expiryDate: { toDate: () => late },
                createdAt: { toDate: () => new Date() },
                updatedAt: { toDate: () => new Date() },
                receiptPhotos: [],
              }),
            },
            {
              id: 'doc1',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'insurance',
                title: 'Early',
                expiryDate: { toDate: () => early },
                createdAt: { toDate: () => new Date() },
                updatedAt: { toDate: () => new Date() },
                receiptPhotos: [],
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const docs = onUpdate.mock.calls[0][0];
      expect(docs[0].id).toBe('doc1');
      expect(docs[1].id).toBe('doc2');
    });

    test('defaults receiptPhotos to empty array when null', async () => {
      mockOnSnapshot.mockImplementation((_q, callback) => {
        callback({
          docs: [
            {
              id: 'doc1',
              data: () => ({
                vehicleId: 'v1',
                userId: 'user123',
                type: 'insurance',
                title: 'Test',
                expiryDate: { toDate: () => new Date('2027-01-01') },
                createdAt: { toDate: () => new Date() },
                updatedAt: { toDate: () => new Date() },
                receiptPhotos: null,
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getVehicleDocuments(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const docs = onUpdate.mock.calls[0][0];
      expect(docs[0].receiptPhotos).toEqual([]);
    });
  });

  describe('addVehicleDocument', () => {
    test('calls setDoc with userId and timestamps', async () => {
      await provider.addVehicleDocument({
        vehicleId: 'v1',
        type: 'insurance',
        title: 'New Policy',
        expiryDate: new Date('2027-01-01'),
      });

      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          vehicleId: 'v1',
          type: 'insurance',
          title: 'New Policy',
          userId: 'user123',
        }),
      );
    });
  });

  describe('updateVehicleDocument', () => {
    test('calls updateDoc with updated fields and timestamp', async () => {
      await provider.updateVehicleDocument('doc1', { title: 'Updated Title' });

      expect(mockDoc).toHaveBeenCalled();
      expect(mockUpdateDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          title: 'Updated Title',
        }),
      );
    });
  });

  describe('deleteVehicleDocument', () => {
    test('calls deleteDoc with the document reference', async () => {
      await provider.deleteVehicleDocument('doc1');

      expect(mockDoc).toHaveBeenCalled();
      expect(mockDeleteDoc).toHaveBeenCalled();
    });
  });
});
