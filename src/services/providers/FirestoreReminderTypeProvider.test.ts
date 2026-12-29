import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockAddDoc = vi.hoisted(() => vi.fn().mockResolvedValue({ id: 'new-doc-id' }));
const mockUpdateDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockDeleteDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockGetDocs = vi.hoisted(() => vi.fn().mockResolvedValue({ empty: true, docs: [] }));
const mockGetDoc = vi.hoisted(() => vi.fn().mockResolvedValue({ exists: () => false }));
const mockDoc = vi.hoisted(() => vi.fn().mockReturnValue({ id: 'doc-ref' }));
const mockCollection = vi.hoisted(() => vi.fn().mockReturnValue('collection-ref'));
const mockQuery = vi.hoisted(() => vi.fn().mockReturnValue('query-ref'));
const mockWhere = vi.hoisted(() => vi.fn().mockReturnValue('where-constraint'));

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
}));

vi.mock('../firebase', () => ({
  db: {},
}));

vi.mock('../../utils/cleanData', () => ({
  cleanData: (data: unknown) => data,
}));

import { FirestoreReminderTypeProvider } from './FirestoreReminderTypeProvider';
import { syncIdentityMapTable, vehiclesTable } from '../localDb';

describe('FirestoreReminderTypeProvider', () => {
  let provider: FirestoreReminderTypeProvider;

  beforeEach(async () => {
    vi.clearAllMocks();
    await syncIdentityMapTable.clear();
    await syncIdentityMapTable.add({
      userId: 'user123', entityType: 'vehicle', localId: 'v1', remoteId: 'v1',
      createdAt: new Date(), updatedAt: new Date(),
    });
    provider = new FirestoreReminderTypeProvider('user123');
  });

  test('throws error if no userId provided', () => {
    expect(() => new FirestoreReminderTypeProvider('')).toThrow(
      'FirestoreReminderTypeProvider requires a user ID.',
    );
  });

  describe('getReminderTypes', () => {
    test('sets up onSnapshot listener and returns unsubscribe', async () => {
      const mockUnsub = vi.fn();
      mockOnSnapshot.mockReturnValue(mockUnsub);

      const onUpdate = vi.fn();
      const unsub = provider.getReminderTypes(onUpdate);

      await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
      expect(typeof unsub).toBe('function');
      unsub();
    });

    test('ignores cache-only snapshots before persisting remote identities', async () => {
      mockOnSnapshot.mockImplementation((_q, _options, callback) => {
        callback({
          metadata: { fromCache: true },
          docs: [{
            id: 'stale-custom-type',
            data: () => ({ name: 'Stale Type', icon: '⚙️', userId: 'user123' }),
          }],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getReminderTypes(onUpdate);
      await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
      await Promise.resolve();

      expect(onUpdate).not.toHaveBeenCalled();
      expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
        .equals(['user123', 'reminderType', 'stale-custom-type']).first()).toBeUndefined();
    });

    test('maps snapshot docs to ReminderType objects', async () => {
      mockOnSnapshot.mockImplementation((_q, _options, callback) => {
        callback({
          metadata: { fromCache: false },
          docs: [
            {
              id: 'custom-1',
              data: () => ({
                name: 'Custom Type',
                icon: '⚙️',
                userId: 'user123',
                defaultIntervalKm: 10000,
                defaultIntervalDays: 365,
              }),
            },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getReminderTypes(onUpdate);

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'custom-1',
          name: 'Custom Type',
          icon: '⚙️',
          isCustom: true,
        }),
      ]));
    });

    test('exposes the mapped local reminder ID used by mirrored Vehicle intervals', async () => {
      await syncIdentityMapTable.add({
        userId: 'user123',
        entityType: 'reminderType',
        localId: 'local-custom-brakes',
        remoteId: 'cloud-custom-brakes',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await vehiclesTable.add({
        userId: 'user123',
        nickname: 'Test vehicle',
        createdAt: new Date(),
        updatedAt: new Date(),
        reminderIntervals: { 'cloud-custom-brakes': { km: 12000 } },
      });
      mockOnSnapshot.mockImplementation((_q, _options, callback) => {
        callback({
          metadata: { fromCache: false },
          docs: [{
            id: 'cloud-custom-brakes',
            data: () => ({ name: 'Brake Pads', userId: 'user123' }),
          }],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getReminderTypes(onUpdate);
      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      expect(onUpdate.mock.calls[0][0]).toEqual([
        expect.objectContaining({ id: 'local-custom-brakes', name: 'Brake Pads' }),
      ]);
      const [vehicle] = await vehiclesTable.where('userId').equals('user123').toArray();
      expect(vehicle.reminderIntervals).toEqual({ 'local-custom-brakes': { km: 12000 } });
    });

    test('filters by vehicleId when provided', async () => {
      mockOnSnapshot.mockImplementation((_q, _options, callback) => {
        callback({
          metadata: { fromCache: false },
          docs: [
            { id: 't1', data: () => ({ name: 'Type 1', icon: '🔧', vehicleId: 'v1' }) },
            { id: 't2', data: () => ({ name: 'Type 2', icon: '🔋', vehicleId: 'v2' }) },
            { id: 't3', data: () => ({ name: 'Global', icon: '🌐' }) },
          ],
        });
        return vi.fn();
      });

      const onUpdate = vi.fn();
      provider.getReminderTypes(onUpdate, 'v1');

      await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const received = onUpdate.mock.calls[0][0];
      expect(received).toHaveLength(2); // t1 (matches) + t3 (global, no vehicleId)
    });
  });

  describe('getAll', () => {
    test('returns all types for user', async () => {
      mockGetDocs.mockResolvedValue({
        docs: [
          { id: 'c1', data: () => ({ name: 'Custom 1', icon: '⚙️', userId: 'user123' }) },
          { id: 'c2', data: () => ({ name: 'Custom 2', icon: '🔧', userId: 'user123' }) },
        ],
      });

      const result = await provider.getAll();
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual(expect.objectContaining({ id: 'c1', isCustom: true }));
    });

    test('filters by vehicleId when provided', async () => {
      mockGetDocs.mockResolvedValue({
        docs: [
          { id: 'c1', data: () => ({ name: 'Type 1', icon: '⚙️', vehicleId: 'v1' }) },
          { id: 'c2', data: () => ({ name: 'Type 2', icon: '🔧', vehicleId: 'v2' }) },
          { id: 'c3', data: () => ({ name: 'Global', icon: '🌐' }) },
        ],
      });

      const result = await provider.getAll('v1');
      expect(result).toHaveLength(2); // c1 + c3 (global)
    });
  });

  describe('getById', () => {
    test('returns null when document does not exist', async () => {
      mockGetDoc.mockResolvedValue({ exists: () => false });

      const result = await provider.getById('nonexistent');
      expect(result).toBeNull();
    });

    test('returns null when document belongs to different user', async () => {
      mockGetDoc.mockResolvedValue({
        exists: () => true,
        id: 'c1',
        data: () => ({ name: 'Type', icon: '⚙️', userId: 'other-user' }),
      });

      const result = await provider.getById('c1');
      expect(result).toBeNull();
    });

    test('returns type when found and belongs to user', async () => {
      mockGetDoc.mockResolvedValue({
        exists: () => true,
        id: 'c1',
        data: () => ({ name: 'Custom', icon: '⚙️', userId: 'user123', defaultIntervalKm: 5000 }),
      });

      const result = await provider.getById('c1');
      expect(result).toEqual(
        expect.objectContaining({
          id: 'c1',
          name: 'Custom',
          isCustom: true,
          defaultIntervalKm: 5000,
        }),
      );
    });
  });

  describe('create', () => {
    test('creates document and returns its ID', async () => {
      mockAddDoc.mockResolvedValue({ id: 'generated-id' });

      const result = await provider.create({
        name: 'Air Filter',
        icon: '🌬️',
        isCustom: true,
      });

      expect(result).toBe('generated-id');
      expect(mockAddDoc).toHaveBeenCalledWith(
        'collection-ref',
        expect.objectContaining({
          name: 'Air Filter',
          icon: '🌬️',
          userId: 'user123',
          isCustom: true,
        }),
      );
    });
  });

  describe('update', () => {
    test('updates document with provided data', async () => {
      await provider.update('c1', { name: 'Updated Name' });

      expect(mockDoc).toHaveBeenCalled();
      expect(mockUpdateDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          name: 'Updated Name',
        }),
      );
    });
  });

  describe('delete', () => {
    test('deletes document', async () => {
      await provider.delete('c1');
      expect(mockDeleteDoc).toHaveBeenCalled();
    });
  });
});
