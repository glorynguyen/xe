import { describe, test, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const transactionGet = vi.fn();
  const transactionSet = vi.fn();
  const transactionUpdate = vi.fn();
  const runTransaction = vi.fn(async (_db: unknown, callback: (tx: unknown) => unknown) =>
    callback({ get: transactionGet, set: transactionSet, update: transactionUpdate }),
  );
  const onSnapshot = vi.fn();
  const getDocs = vi.fn().mockResolvedValue({ docs: [] });
  const doc = vi.fn((...args: unknown[]) =>
    args.length === 2 ? { id: args[1], kind: 'intent' } : { id: 'record-id' },
  );
  const collection = vi.fn().mockReturnValue('collection-ref');
  const query = vi.fn().mockReturnValue('query-ref');
  const where = vi.fn().mockReturnValue('where-constraint');
  const orderBy = vi.fn().mockReturnValue('order-constraint');
  return {
    transactionGet, transactionSet, transactionUpdate, runTransaction,
    onSnapshot, getDocs, doc, collection, query, where, orderBy,
  };
});

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mocks.collection(...args),
  doc: (...args: unknown[]) => mocks.doc(...args),
  query: (...args: unknown[]) => mocks.query(...args),
  where: (...args: unknown[]) => mocks.where(...args),
  onSnapshot: (...args: unknown[]) => mocks.onSnapshot(...args),
  orderBy: (...args: unknown[]) => mocks.orderBy(...args),
  getDocs: (...args: unknown[]) => mocks.getDocs(...args),
  runTransaction: (db: unknown, callback: (tx: unknown) => unknown) => mocks.runTransaction(db, callback),
  Timestamp: {
    now: () => ({ seconds: 1000, nanoseconds: 0 }),
    fromDate: (date: Date) => ({ seconds: date.getTime() / 1000, nanoseconds: 0 }),
  },
}));

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('../../utils/cleanData', () => ({ cleanData: (data: unknown) => data }));

import { FirestoreMaintenanceRecordProvider } from './FirestoreMaintenanceRecordProvider';
import { syncIdentityMapTable } from '../localDb';

describe('FirestoreMaintenanceRecordProvider revision contract', () => {
  let provider: FirestoreMaintenanceRecordProvider;

  beforeEach(async () => {
    vi.clearAllMocks();
    await syncIdentityMapTable.clear();
    await syncIdentityMapTable.add({
      userId: 'user123', entityType: 'vehicle', localId: '42', remoteId: 'vehicle-1',
      createdAt: new Date(), updatedAt: new Date(),
    });
    vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValue('stable-operation-id') });
    provider = new FirestoreMaintenanceRecordProvider('user123');
    mocks.transactionGet.mockResolvedValue({ exists: () => false });
  });

  test('requires an authenticated user ID', () => {
    expect(() => new FirestoreMaintenanceRecordProvider('')).toThrow(
      'FirestoreMaintenanceRecordProvider requires a user ID.',
    );
  });

  test('creates revision 1 with immutable create and mutation receipts', async () => {
    await provider.addMaintenanceRecord({
      vehicleId: 'vehicle-1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'),
      odometer: 50000,
    });

    expect(mocks.runTransaction).toHaveBeenCalled();
    expect(mocks.transactionSet).toHaveBeenCalledWith(
      { id: 'record-id' },
      expect.objectContaining({
        userId: 'user123',
        revision: 1,
        isDeleted: false,
        createOperationId: 'stable-operation-id',
        lastMutationOperationId: 'stable-operation-id',
        lastMutationRevision: 1,
      }),
    );
  });

  test('creates one durable upload intent per unique receipt photo in the same transaction', async () => {
    await provider.addMaintenanceRecord({
      vehicleId: 'vehicle-1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'),
      odometer: 50000,
      receiptPhotos: [
        { id: 'photo-1', size: 1200 },
        { id: 'photo-1', size: 1200 },
        { id: 'photo-2', size: 2400 },
      ],
    });
    expect(mocks.transactionSet).toHaveBeenCalledTimes(3);
    expect(mocks.transactionSet).toHaveBeenCalledWith(
      { id: 'stable-operation-id_photo-1_upload', kind: 'intent' },
      expect.objectContaining({
        userId: 'user123',
        maintenanceRecordId: 'record-id',
        photoId: 'photo-1',
        action: 'upload',
        status: 'pending',
        attemptCount: 0,
        operationId: 'stable-operation-id',
        recordRevision: 1,
      }),
    );
  });
  test('increments revision transactionally on update and records added and removed photo intents', async () => {
    mocks.transactionGet.mockResolvedValue({
      exists: () => true,
      data: () => ({
        userId: 'user123', revision: 4, isDeleted: false,
        receiptPhotos: [{ id: 'photo-old', size: 100 }],
      }),
    });

    await provider.updateMaintenanceRecord('record-1', {
      odometer: 55000,
      receiptPhotos: [{ id: 'photo-new', size: 200 }],
    });

    expect(mocks.transactionUpdate).toHaveBeenCalledWith(
      { id: 'record-id' },
      expect.objectContaining({
        odometer: 55000,
        revision: 5,
        lastMutationOperationId: 'stable-operation-id',
        lastMutationRevision: 5,
      }),
    );
    expect(mocks.transactionSet).toHaveBeenCalledTimes(2);
    expect(mocks.transactionSet).toHaveBeenCalledWith(
      { id: 'stable-operation-id_photo-new_upload', kind: 'intent' },
      expect.objectContaining({ action: 'upload', recordRevision: 5 }),
    );
    expect(mocks.transactionSet).toHaveBeenCalledWith(
      { id: 'stable-operation-id_photo-old_delete', kind: 'intent' },
      expect.objectContaining({ action: 'delete', recordRevision: 5 }),
    );
  });

  test('rejects updates by another account and refuses updates to tombstones', async () => {
    mocks.transactionGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ userId: 'another-user', revision: 1 }),
    });
    await expect(provider.updateMaintenanceRecord('record-1', { odometer: 55000 }))
      .rejects.toThrow('permission to update');

    mocks.transactionGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ userId: 'user123', revision: 1, isDeleted: true }),
    });
    await expect(provider.updateMaintenanceRecord('record-1', { odometer: 55000 }))
      .rejects.toThrow('Deleted maintenance records');
  });

  test('deletes with a revisioned tombstone rather than physically deleting', async () => {
    mocks.transactionGet.mockResolvedValue({
      exists: () => true,
      data: () => ({
        userId: 'user123', revision: 2, isDeleted: false,
        receiptPhotos: [{ id: 'photo-delete', size: 100 }],
      }),
    });

    await provider.deleteMaintenanceRecord('record-1');

    expect(mocks.transactionUpdate).toHaveBeenCalledWith(
      { id: 'record-id' },
      expect.objectContaining({
        isDeleted: true,
        revision: 3,
        lastMutationOperationId: 'stable-operation-id',
        lastMutationRevision: 3,
      }),
    );
    expect(mocks.transactionSet).toHaveBeenCalledWith(
      { id: 'stable-operation-id_photo-delete_delete', kind: 'intent' },
      expect.objectContaining({ action: 'delete', recordRevision: 3 }),
    );
  });

  test('mirrors all Reminder Types when requested by the local-first hook', async () => {
    mocks.onSnapshot.mockReturnValue(vi.fn());
    const stop = provider.getMaintenanceRecords(vi.fn(), '42', undefined, true);
    await vi.waitFor(() => expect(mocks.onSnapshot).toHaveBeenCalled());
    expect(mocks.where).toHaveBeenCalledWith('vehicleId', '==', 'vehicle-1');
    expect(mocks.where).not.toHaveBeenCalledWith('reminderTypeId', '==', 'oil-change');
    stop();
  });

  test('ignores cache-only snapshots before materializing account data', async () => {
    mocks.onSnapshot.mockImplementation((_query: unknown, _options: unknown, callback: (snapshot: unknown) => void) => {
      callback({ metadata: { fromCache: true }, docs: [] });
      return vi.fn();
    });

    const onUpdate = vi.fn();
    const stop = provider.getMaintenanceRecords(onUpdate);
    await vi.waitFor(() => expect(mocks.onSnapshot).toHaveBeenCalled());
    await Promise.resolve();

    expect(onUpdate).not.toHaveBeenCalled();
    stop();
  });

  test('hides tombstones from listeners and last-record lookup', async () => {
    const unsubscribe = vi.fn();
    mocks.onSnapshot.mockImplementation((_query: unknown, _options: unknown, callback: (snapshot: unknown) => void) => {
      callback({
        metadata: { fromCache: false },
        docs: [
          { id: 'deleted', data: () => ({ isDeleted: true }) },
          { id: 'active', data: () => ({ isDeleted: false, date: { toDate: () => new Date() } }) },
        ],
      });
      return unsubscribe;
    });
    const onUpdate = vi.fn();
    const stop = provider.getMaintenanceRecords(onUpdate);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledWith([expect.objectContaining({ id: 'active' })]));
    expect(typeof stop).toBe('function');
    stop();
    expect(unsubscribe).toHaveBeenCalled();

    mocks.getDocs.mockResolvedValue({
      docs: [
        { id: 'deleted', data: () => ({ isDeleted: true }) },
        { id: 'active', data: () => ({ isDeleted: false, date: { toDate: () => new Date() } }) },
      ],
    });
    await expect(provider.getLastMaintenanceRecord('vehicle-1', 'oil-change'))
      .resolves.toEqual(expect.objectContaining({ id: 'active' }));
    expect(mocks.where).toHaveBeenCalledWith('vehicleId', '==', 'vehicle-1');
    expect(mocks.where).not.toHaveBeenCalledWith('vehicleId', '==', '42');
  });
});
