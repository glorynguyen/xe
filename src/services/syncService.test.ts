import { vi, describe, test, expect, beforeEach } from 'vitest';

const mockIdentityQuery = vi.hoisted(() => ({
  first: vi.fn().mockResolvedValue(undefined),
  toArray: vi.fn().mockResolvedValue([]),
  delete: vi.fn().mockResolvedValue(0),
}));
const mockIdentityTable = vi.hoisted(() => ({
  add: vi.fn().mockResolvedValue(1),
  where: vi.fn(() => ({
    equals: vi.fn(() => mockIdentityQuery),
  })),
}));
const mockOutboxQuery = vi.hoisted(() => ({
  filter: vi.fn().mockReturnThis(),
  toArray: vi.fn().mockResolvedValue([]),
  count: vi.fn().mockResolvedValue(0),
}));
const mockOutboxTable = vi.hoisted(() => ({
  where: vi.fn(() => ({
    equals: vi.fn(() => mockOutboxQuery),
  })),
  add: vi.fn().mockResolvedValue(undefined),
}));
const mockScopedCollection = vi.hoisted(() => ({
  filter: vi.fn().mockReturnThis(),
  delete: vi.fn().mockResolvedValue(0),
  modify: vi.fn().mockResolvedValue(0),
}));
const mockVehicleTransaction = vi.hoisted(() => ({
  get: vi.fn().mockResolvedValue({ exists: () => false, data: () => ({}) }),
  set: vi.fn(),
}));
const mockRunTransaction = vi.hoisted(() =>
  vi.fn(async (_firestore: unknown, callback: (transaction: unknown) => unknown) =>
    callback(mockVehicleTransaction),
  ),
);

vi.mock('./localDb', () => ({
  vehiclesTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn(),
    clear: vi.fn(),
    add: vi.fn().mockResolvedValue(1),
    update: vi.fn().mockResolvedValue(1),
  },
  oilChangesTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue(1),
  },
  fuelRecordsTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn().mockResolvedValue([]),
  },
  partsTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue(1),
  },
  maintenanceRecordsTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn(),
    clear: vi.fn(),
    add: vi.fn(),
    update: vi.fn().mockResolvedValue(1),
  },
  reminderTypesTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn(),
    clear: vi.fn(),
    add: vi.fn().mockResolvedValue(2),
    delete: vi.fn(),
    update: vi.fn(),
    where: vi.fn(),
  },
  inspectionChecklistStatesTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn(),
    clear: vi.fn(),
    put: vi.fn(),
  },
  inspectionLogsTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn(),
    clear: vi.fn(),
    put: vi.fn(),
  },
  vehicleDocumentsTable: {
    toCollection: vi.fn(() => mockScopedCollection),
    toArray: vi.fn(),
    clear: vi.fn(),
    put: vi.fn(),
  },
  syncIdentityMapTable: mockIdentityTable,
  syncOutboxTable: mockOutboxTable,
  default: {
    transaction: vi.fn(async (...args: unknown[]) => {
      const callback = args[args.length - 1] as () => Promise<unknown>;
      return callback();
    }),
  },
}));

vi.mock('./firebase', () => ({
  db: {},
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
  doc: vi.fn(() => ({ id: 'mock-id' })),
  setDoc: vi.fn(),
  Timestamp: {
    fromDate: vi.fn((date) => date),
    now: vi.fn(() => new Date()),
  },
  runTransaction: (firestore: unknown, callback: (transaction: unknown) => unknown) =>
    mockRunTransaction(firestore, callback),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    commit: vi.fn(),
  })),
}));

import { SyncService, performUserSignInSync } from './syncService';
import {
  vehiclesTable,
  oilChangesTable,
  maintenanceRecordsTable,
  reminderTypesTable,
  fuelRecordsTable,
  partsTable,
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  vehicleDocumentsTable,
} from './localDb';
import { getDocs, setDoc, writeBatch } from 'firebase/firestore';

describe('SyncService', () => {
  const userId = 'user123';
  let syncService: SyncService;

  beforeEach(() => {
    vi.clearAllMocks();
    mockIdentityQuery.first.mockResolvedValue(undefined);
    mockIdentityQuery.toArray.mockResolvedValue([]);
    mockIdentityQuery.delete.mockResolvedValue(0);
    mockOutboxQuery.toArray.mockResolvedValue([]);
    mockOutboxQuery.count.mockResolvedValue(0);
    mockOutboxTable.add.mockResolvedValue(undefined);
    mockIdentityTable.add.mockResolvedValue(1);
    mockVehicleTransaction.get.mockResolvedValue({ exists: () => false, data: () => ({}) });
    mockVehicleTransaction.set.mockClear();
    mockRunTransaction.mockImplementation(async (_firestore, callback) =>
      callback(mockVehicleTransaction),
    );
    (writeBatch as any).mockImplementation(() => ({
      set: vi.fn(),
      commit: vi.fn().mockResolvedValue(undefined),
    }));
    syncService = new SyncService(userId);
    localStorage.clear();
    // Setup default mock for reminderTypesTable.where
    (reminderTypesTable.where as any).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
        delete: vi.fn().mockResolvedValue(undefined),
      }),
    });
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    (setDoc as any).mockResolvedValue(undefined);
  });

  describe('legacy ownership recovery', () => {
    test('does not treat device-local oil changes, fuel or parts as sync conflicts', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
      (inspectionLogsTable.toArray as any).mockResolvedValue([]);
      (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
      (oilChangesTable.toArray as any).mockResolvedValue([{ id: 1, userId: 'local' }]);
      (fuelRecordsTable.toArray as any).mockResolvedValue([{ id: 'fuel-1', userId: 'local' }]);
      (partsTable.toArray as any).mockResolvedValue([{ id: 'part-1', userId: 'local' }]);

      await expect(syncService.hasUnclaimedLocalData()).resolves.toBe(false);
    });

    test('recovers legacy sync data only for the sole account with a completed migration', async () => {
      localStorage.setItem(`migration_completed_${userId}`, 'true');
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: 'local' }]);

      await expect(syncService.claimLegacyDataForReturningAccount()).resolves.toBe(true);
      const predicate = (mockScopedCollection.filter as any).mock.calls[0][0];
      expect(predicate({ userId: 'local' })).toBe(true);
      expect(predicate({ userId: 'another-account' })).toBe(false);
      expect(mockScopedCollection.modify).toHaveBeenCalled();
    });

    test('does not guess ownership when another account has a completed migration', async () => {
      localStorage.setItem(`migration_completed_${userId}`, 'true');
      localStorage.setItem('migration_completed_other-account', 'true');

      await expect(syncService.claimLegacyDataForReturningAccount()).resolves.toBe(false);
      expect(mockScopedCollection.modify).not.toHaveBeenCalled();
    });

    test('does not recover ownership while account outbox operations are pending', async () => {
      localStorage.setItem(`migration_completed_${userId}`, 'true');
      mockOutboxQuery.count.mockResolvedValueOnce(1);

      await expect(syncService.claimLegacyDataForReturningAccount()).rejects.toThrow(
        'Cannot claim local data while 1 sync operation(s) are pending; replay or reconcile them first.',
      );
      expect(mockScopedCollection.modify).not.toHaveBeenCalled();
    });
  });

  describe('checkSyncStatus', () => {
    test('should return correct status', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1 }]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
      (inspectionLogsTable.toArray as any).mockResolvedValue([]);
      (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
      (getDocs as any).mockResolvedValue({ empty: true });

      const status = await syncService.checkSyncStatus();

      expect(status.hasLocalData).toBe(false);
      expect(status.hasUnclaimedLocalData).toBe(true);
      expect(status.hasCloudData).toBe(false);
      expect(status.migrationCompleted).toBe(false);
    });

    test('should return migration completed if flag set', async () => {
      localStorage.setItem(`migration_completed_${userId}`, 'true');
      localStorage.setItem(`last_sync_${userId}`, '123456');
      (vehiclesTable.toArray as any).mockResolvedValue([]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
      (inspectionLogsTable.toArray as any).mockResolvedValue([]);
      (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
      (getDocs as any).mockResolvedValue({ empty: false });

      const status = await syncService.checkSyncStatus();
      expect(status.migrationCompleted).toBe(true);
      expect(status.lastSyncTimestamp).toBe(123456);
      expect(status.hasCloudData).toBe(true);
    });
  });

  describe('performInitialMigration', () => {
    test('queues Fuel Records, Parts and legacy Oil Changes as distinct outbox entities', async () => {
      const now = new Date('2026-01-03T00:00:00.000Z');
      (vehiclesTable.toArray as any).mockResolvedValue([{
        id: 7, userId, nickname: 'Expanded migration car', createdAt: now, updatedAt: now,
      }]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (fuelRecordsTable.toArray as any).mockResolvedValue([{
        id: 'fuel-local-1', userId, vehicleId: '7', date: now, odometer: 12000,
        liters: 35, fullTank: true, createdAt: now,
      }]);
      (partsTable.toArray as any).mockResolvedValue([{
        id: 'part-local-1', userId, vehicleId: '7', name: 'Air filter', quantity: 2,
        createdAt: now, updatedAt: now,
      }]);
      (oilChangesTable.toArray as any).mockResolvedValue([{
        id: 42, userId, vehicleId: 7, date: now, odometer: 12000, notes: 'Legacy row', createdAt: now,
      }]);
      (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
      (inspectionLogsTable.toArray as any).mockResolvedValue([]);
      (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
      mockOutboxQuery.toArray.mockResolvedValue([]);

      const result = await syncService.performInitialMigration();
      const operations = mockOutboxTable.add.mock.calls.map(([entry]) => entry);
      const fuelOperation = operations.find((entry) => entry.entityType === 'fuelRecord');
      const partOperation = operations.find((entry) => entry.entityType === 'part');
      const oilOperation = operations.find((entry) => entry.entityType === 'oilChange');

      expect(result.success).toBe(true);
      expect(fuelOperation).toEqual(expect.objectContaining({
        operationId: 'migration_' + userId + '_fuelRecord_fuel-local-1',
        entityType: 'fuelRecord', localId: 'fuel-local-1', operationType: 'create',
        payload: expect.objectContaining({ vehicleId: 'mock-id', liters: 35 }),
      }));
      expect(partOperation).toEqual(expect.objectContaining({
        operationId: 'migration_' + userId + '_part_part-local-1',
        entityType: 'part', localId: 'part-local-1', operationType: 'create',
        payload: expect.objectContaining({ vehicleId: 'mock-id', name: 'Air filter', quantity: 2 }),
      }));
      expect(oilOperation).toEqual(expect.objectContaining({
        operationId: 'migration_' + userId + '_oilChange_42',
        entityType: 'oilChange', localId: '42', operationType: 'create', baseRevision: 0,
        remoteId: expect.stringMatching(new RegExp('^legacy_' + userId + '_oilChange_[0-9a-f-]{36}
      const localVehicles = [{ id: 1, userId, nickname: 'Car 1', createdAt: new Date() }];
      const localRecords = [
        {
          id: 101,
          userId,
          vehicleId: 1,
          reminderTypeId: 'oil-change',
          odometer: 1000,
          date: new Date(),
          createdAt: new Date(),
        },
      ];
      const localTypes = [{ id: 'custom-1', userId, name: 'Custom', isCustom: true }];

      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue(localRecords);
      (reminderTypesTable.toArray as any).mockResolvedValue(localTypes);
      (getDocs as any).mockResolvedValue({ docs: [] }); // for types second pass

      const batchCommitMock = vi.fn();
      const batchSetMock = vi.fn();
      (writeBatch as any).mockReturnValue({
        set: batchSetMock,
        commit: batchCommitMock,
      });

      const result = await syncService.performInitialMigration();

      expect(result.success).toBe(true);
      expect(result.vehiclesMigrated).toBe(1);
      expect(result.recordsMigrated).toBe(1);
      expect(result.typesMigrated).toBe(1);
      expect(mockRunTransaction).toHaveBeenCalled();
      expect(mockVehicleTransaction.set).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId, revision: 1 }),
      );
      expect(vehiclesTable.update).toHaveBeenCalledWith(1, { syncRevision: 1 });
      expect(setDoc).toHaveBeenCalled();
      expect(batchCommitMock).toHaveBeenCalled();
      expect(batchSetMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          revision: 1,
          isDeleted: false,
          createOperationId: expect.stringContaining(`migration_${userId}_`),
          lastMutationRevision: 1,
        }),
      );
      expect(maintenanceRecordsTable.update).toHaveBeenCalledWith(101, { syncRevision: 1 });
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBe('true');
    });

    test('chunks more than 450 maintenance records into separate Firestore batches', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([
        { id: 1, userId, nickname: 'Car 1', createdAt: new Date() },
      ]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue(
        Array.from({ length: 451 }, (_, index) => ({
          id: index + 1,
          userId,
          vehicleId: 1,
          reminderTypeId: 'oil-change',
          date: new Date(),
          odometer: index,
          createdAt: new Date(),
        })),
      );
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (setDoc as any).mockResolvedValue(undefined);

      const commits = [vi.fn().mockResolvedValue(undefined), vi.fn().mockResolvedValue(undefined)];
      let batchIndex = 0;
      (writeBatch as any).mockImplementation(() => ({
        set: vi.fn(),
        commit: commits[batchIndex++],
      }));

      const result = await syncService.performInitialMigration();

      expect(result.success).toBe(true);
      expect(result.recordsMigrated).toBe(451);
      expect(writeBatch).toHaveBeenCalledTimes(2);
      expect(commits[0]).toHaveBeenCalledTimes(1);
      expect(commits[1]).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBe('true');
    });

    test('should migrate inspection data with string local vehicle IDs', async () => {
      const inspectionDate = new Date('2026-05-01T12:00:00Z');
      (vehiclesTable.toArray as any).mockResolvedValue([
        { id: 1, userId, nickname: 'Car 1', createdAt: new Date() },
      ]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([
        { userId, vehicleId: '1', checkedItems: { 'oil-level': true }, updatedAt: inspectionDate },
      ]);
      (inspectionLogsTable.toArray as any).mockResolvedValue([
        {
          id: 'log-1',
          userId,
          vehicleId: '1',
          vehicleName: 'Car 1',
          date: inspectionDate,
          itemCount: 1,
          totalItems: 14,
        },
      ]);
      (getDocs as any).mockResolvedValue({ docs: [] });

      await syncService.performInitialMigration();

      expect(setDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId,
          vehicleId: 'mock-id',
          checkedItems: { 'oil-level': true },
          isDeleted: false,
          updatedAt: inspectionDate,
        }),
        { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
      );
      expect(setDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId,
          vehicleId: 'mock-id',
          vehicleName: 'Car 1',
          date: inspectionDate,
          itemCount: 1,
          totalItems: 14,
        }),
      );
    });

    test('should handle vehicle migration failure and continue', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId, nickname: 'Fail' }]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      mockRunTransaction.mockRejectedValueOnce(new Error('Firestore Fail'));

      const result = await syncService.performInitialMigration();
      expect(result.success).toBe(false);
      expect(result.errors).toContain('Failed to migrate vehicle: Fail');
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBeNull();
    });

    test('should handle record migration failure', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId, nickname: 'Car' }]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([
        { id: 102, userId, vehicleId: 2 },
      ]); // ID mismatch
      (reminderTypesTable.toArray as any).mockResolvedValue([]);

      const result = await syncService.performInitialMigration();
      expect(result.errors).toContain('Failed to migrate record: vehicle ID not found');
    });

    test('should handle maintenance record migration error', async () => {
      const localVehicles = [{ id: 1, userId, nickname: 'Car' }];
      const localRecords = [{ id: 103, userId, vehicleId: 1, reminderTypeId: 'oil-change' }];
      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue(localRecords);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);

      const batchSetMock = vi.fn().mockImplementation(() => {
        throw new Error('Batch Set Fail');
      });
      (writeBatch as any).mockReturnValue({
        set: batchSetMock,
        commit: vi.fn(),
      });

      const result = await syncService.performInitialMigration();
      expect(result.errors).toContain('Failed to migrate maintenance record');
    });

    test('should handle overall catch block', async () => {
      (vehiclesTable.toArray as any).mockRejectedValue(new Error('DB Error'));
      const result = await syncService.performInitialMigration();
      expect(result.success).toBe(false);
      expect(result.errors[0]).toContain('Migration failed: DB Error');
    });
  });

  test('clearLocalData deletes only records owned by the active account when no operations are pending', async () => {
    (reminderTypesTable.toArray as any).mockResolvedValue([
      { id: 'custom-1', userId, isCustom: true },
    ]);
    mockScopedCollection.delete.mockClear();
    await syncService.clearLocalData();
    expect(vehiclesTable.toCollection).toHaveBeenCalled();
    expect(maintenanceRecordsTable.toCollection).toHaveBeenCalled();
    expect(inspectionChecklistStatesTable.toCollection).toHaveBeenCalled();
    expect(inspectionLogsTable.toCollection).toHaveBeenCalled();
    expect(vehicleDocumentsTable.toCollection).toHaveBeenCalled();
    expect(reminderTypesTable.toCollection).toHaveBeenCalled();
    expect(oilChangesTable.toCollection).toHaveBeenCalled();
    expect(fuelRecordsTable.toCollection).toHaveBeenCalled();
    expect(partsTable.toCollection).toHaveBeenCalled();
    expect(mockScopedCollection.filter).toHaveBeenCalled();
    expect(mockScopedCollection.delete).toHaveBeenCalledTimes(9);
    expect(mockOutboxQuery.count).toHaveBeenCalled();
  });

  test('clearLocalData refuses to delete account data or identities while operations are pending', async () => {
    mockScopedCollection.delete.mockClear();
    mockIdentityQuery.delete.mockClear();
    mockOutboxQuery.count.mockResolvedValueOnce(2);

    await expect(syncService.clearLocalData()).rejects.toThrow(
      'Cannot clear the local cache while 2 sync operation(s) are pending.',
    );

    expect(mockScopedCollection.delete).not.toHaveBeenCalled();
    expect(mockIdentityQuery.delete).not.toHaveBeenCalled();
  });

  test("does not treat another account's local records as current-account data", async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: 'account-a' }]);
    (oilChangesTable.toArray as any).mockResolvedValue([]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (fuelRecordsTable.toArray as any).mockResolvedValue([]);
    (partsTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: true });

    const status = await syncService.checkSyncStatus();

    expect(status.hasLocalData).toBe(false);
    expect(status.hasUnclaimedLocalData).toBe(false);
  });

  test('clears only active-account rows and preserves other-account and unclaimed rows', async () => {
    await syncService.clearLocalData();

    const vehiclePredicate = (mockScopedCollection.filter as any).mock.calls[0][0];
    expect(vehiclePredicate({ userId })).toBe(true);
    expect(vehiclePredicate({ userId: 'account-a' })).toBe(false);
    expect(vehiclePredicate({ userId: 'local' })).toBe(false);
    expect(vehiclePredicate({})).toBe(false);
  });

  test('claims unclaimed rows only after explicit keep-local choice', async () => {
    const migration = vi.spyOn(syncService, 'performInitialMigration').mockResolvedValue({
      success: true,
    } as any);

    await syncService.handleDataConflict('keep-local');

    expect(mockScopedCollection.modify).toHaveBeenCalled();
    const claim = (mockScopedCollection.modify as any).mock.calls[0][0];
    const legacyRow = { userId: 'local' };
    claim(legacyRow);
    expect(legacyRow.userId).toBe(userId);
    expect(migration).toHaveBeenCalled();
  });

  test('does not claim unclaimed rows while account outbox operations are pending', async () => {
    const migration = vi.spyOn(syncService, 'performInitialMigration');
    mockOutboxQuery.count.mockResolvedValueOnce(1);

    await expect(syncService.handleDataConflict('keep-local')).rejects.toThrow(
      'Cannot claim local data while 1 sync operation(s) are pending; replay or reconcile them first.',
    );

    expect(mockScopedCollection.modify).not.toHaveBeenCalled();
    expect(migration).not.toHaveBeenCalled();
  });

  describe('downloadCloudDataToLocal', () => {
    test('should download cloud data and map IDs', async () => {
      const mockVehiclesSnapshot = {
        docs: [
          {
            id: 'cv1',
            data: () => ({
              nickname: 'Cloud Car',
              reminderIntervals: { ct1: { km: 6000, days: 180 }, invalid: { km: Number.NaN } },
              createdAt: { toDate: () => new Date() },
            }),
          },
        ],
      };
      const mockRecordsSnapshot = {
        docs: [
          {
            id: 'cr1',
            data: () => ({
              vehicleId: 'cv1',
              reminderTypeId: 'ct1',
              odometer: 5000,
              date: { toDate: () => new Date() },
            }),
          },
        ],
      };
      const mockTypesSnapshot = {
        docs: [{ id: 'ct1', data: () => ({ name: 'Custom', isCustom: true }) }],
      };

      (getDocs as any)
        .mockResolvedValueOnce(mockVehiclesSnapshot)
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce(mockRecordsSnapshot)
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce(mockTypesSnapshot)
        .mockResolvedValueOnce({
          docs: [
            { id: 'deleted-checklist', data: () => ({ vehicleId: 'cv1', isDeleted: true, checkedItems: { old: true } }) },
            { id: 'active-checklist', data: () => ({ vehicleId: 'cv1', isDeleted: false, checkedItems: { current: true }, updatedAt: { toDate: () => new Date('2026-12-27T00:00:00Z') } }) },
          ],
        })
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] });

      await syncService.downloadCloudDataToLocal();

      expect(vehiclesTable.toCollection).toHaveBeenCalled();
      // Cache replacement runs inside one Dexie read/write transaction.
      const localDbMock = await import('./localDb');
      expect((localDbMock.default as any).transaction).toHaveBeenCalled();
      expect(reminderTypesTable.add).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Custom' }),
      );
      const importedType = (reminderTypesTable.add as any).mock.calls[0][0];
      expect(importedType).not.toHaveProperty('id');
      expect(maintenanceRecordsTable.add).toHaveBeenCalledWith(
        expect.objectContaining({ reminderTypeId: '2' }),
      );
      expect(vehiclesTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          nickname: 'Cloud Car',
          reminderIntervals: { '2': { km: 6000, days: 180 } },
        }),
      );
      expect(maintenanceRecordsTable.add).toHaveBeenCalledWith(
        expect.objectContaining({ odometer: 5000 }),
      );
      expect(inspectionChecklistStatesTable.put).toHaveBeenCalledTimes(1);
      expect(inspectionChecklistStatesTable.put).toHaveBeenCalledWith(
        expect.objectContaining({ checkedItems: { current: true } }),
      );
    });

    test('fetches cloud snapshots before acquiring the exclusive IndexedDB lock', async () => {
      const lockRequest = vi.fn(
        async (
          _name: string,
          _options: { mode: 'shared' | 'exclusive' },
          callback: () => Promise<unknown>,
        ) => callback(),
      );
      vi.stubGlobal('navigator', { locks: { request: lockRequest } });

      let resolveFetch!: (snapshot: { docs: never[] }) => void;
      (getDocs as any).mockReturnValue(
        new Promise<{ docs: never[] }>((resolve) => {
          resolveFetch = resolve;
        }),
      );

      try {
        const download = syncService.downloadCloudDataToLocal();
        await Promise.resolve();

        expect(getDocs).toHaveBeenCalledTimes(9);
        expect(lockRequest).not.toHaveBeenCalled();

        resolveFetch({ docs: [] });
        await download;

        expect(lockRequest).toHaveBeenCalledTimes(1);
        expect(lockRequest).toHaveBeenCalledWith(
          'oil-reminder:indexeddb-coordination',
          { mode: 'exclusive' },
          expect.any(Function),
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });

    test('should handle download error', async () => {
      (getDocs as any).mockRejectedValue(new Error('Cloud Fail'));
      await expect(syncService.downloadCloudDataToLocal()).rejects.toThrow('Cloud Fail');
    });
  });

  describe('handleDataConflict', () => {
    test('should handle keep-local', async () => {
      const spy = vi.spyOn(syncService, 'performInitialMigration').mockResolvedValue({
        success: true,
      } as any);
      await syncService.handleDataConflict('keep-local');
      expect(spy).toHaveBeenCalled();
    });

    test('should handle keep-cloud and mark completion only after download succeeds', async () => {
      const spy = vi.spyOn(syncService, 'downloadCloudDataToLocal').mockResolvedValue();
      await syncService.handleDataConflict('keep-cloud');
      expect(spy).toHaveBeenCalled();
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBe('true');
    });

    test('should preserve unclaimed rows and keep the claim choice available after keep-cloud', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: 'local' }]);
      const download = vi.spyOn(syncService, 'downloadCloudDataToLocal').mockResolvedValue();

      await syncService.handleDataConflict('keep-cloud');

      expect(download).toHaveBeenCalled();
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBeNull();
    });

    test('should not mark keep-local complete when migration has errors', async () => {
      vi.spyOn(syncService, 'performInitialMigration').mockResolvedValue({
        success: false,
        errors: ['write failed'],
      } as any);
      await expect(syncService.handleDataConflict('keep-local')).rejects.toThrow(
        'Local migration incomplete: write failed',
      );
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBeNull();
    });

    test('rejects merge while related records cannot be reconciled safely', async () => {
      await expect(syncService.handleDataConflict('merge')).rejects.toThrow(
        'Merge is unavailable until all related records can be reconciled safely.',
      );
    });
  });

  describe('Smart Merge', () => {
    test('should merge existing vehicles by nickname', async () => {
      const localVehicles = [{ userId, nickname: 'Car', updatedAt: new Date(2000, 1, 2) }];
      const cloudVehicles = {
        docs: [
          {
            id: 'cv1',
            data: () => ({ nickname: 'Car', updatedAt: { toDate: () => new Date(2000, 1, 1) } }),
          },
        ],
      };

      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (getDocs as any).mockResolvedValue(cloudVehicles);

      await expect(syncService.handleDataConflict('merge')).rejects.toThrow(
        'Merge is unavailable until all related records can be reconciled safely.',
      );
      expect(setDoc).not.toHaveBeenCalled();
    });

    test('should create new cloud vehicles for unique local ones', async () => {
      const localVehicles = [{ userId, nickname: 'Unique', updatedAt: new Date() }];
      const cloudVehicles = { docs: [] };

      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (getDocs as any).mockResolvedValue(cloudVehicles);

      await expect(syncService.handleDataConflict('merge')).rejects.toThrow(
        'Merge is unavailable until all related records can be reconciled safely.',
      );
      expect(setDoc).not.toHaveBeenCalled();
    });
  });
});

describe('performUserSignInSync', () => {
  const mockUser = { uid: 'u1' } as any;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockOutboxQuery.count.mockResolvedValue(0);
    (vehiclesTable.toArray as any).mockResolvedValue([]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    (setDoc as any).mockResolvedValue(undefined);
  });

  test('should return needsUserInput: false if migration completed', async () => {
    localStorage.setItem(`migration_completed_${mockUser.uid}`, 'true');
    (vehiclesTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: true });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(false);
    expect(getDocs).not.toHaveBeenCalled();
    // Check for unclaimed legacy rows before trusting the old completion flag.
    expect(vehiclesTable.toArray).toHaveBeenCalled();
  });

  test('does not let pending account outbox work block a completed returning-account migration', async () => {
    localStorage.setItem(`migration_completed_${mockUser.uid}`, 'true');
    (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: mockUser.uid }]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    mockOutboxQuery.count.mockResolvedValue(1);

    const result = await performUserSignInSync(mockUser);

    expect(result.needsUserInput).toBe(false);
    // No ownership claim is needed because all sync-supported rows are already
    // account-owned; pending outbox intent must remain eligible for replay.
    expect(mockOutboxQuery.count).not.toHaveBeenCalled();
    expect(mockScopedCollection.modify).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
  });

  test('should download if no local data but has cloud data', async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: false, docs: [] });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(false);
    expect(vehiclesTable.toCollection).toHaveBeenCalled();
  });

  test('should ask before claiming legacy local data even when cloud is empty', async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([{ nickname: 'Car', userId: 'local' }]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: true });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(true);
    expect(result.syncStatus?.hasUnclaimedLocalData).toBe(true);
    expect(result.migrationResult).toBeUndefined();
    expect(localStorage.getItem(`migration_completed_${mockUser.uid}`)).toBeNull();
  });

  test('should return needsUserInput: true if both exist', async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([{ nickname: 'Car' }]);
    (getDocs as any).mockResolvedValue({ empty: false });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(true);
  });
});
)),
        payload: expect.objectContaining({ vehicleId: 'mock-id', odometer: 12000, notes: 'Legacy row' }),
      }));
      expect(partsTable.update).toHaveBeenCalledWith('part-local-1', { syncRevision: 1 });
      expect(oilChangesTable.update).toHaveBeenCalledWith(42, { syncRevision: 1 });
    });
    test('should migrate local data to cloud', async () => {
      const localVehicles = [{ id: 1, userId, nickname: 'Car 1', createdAt: new Date() }];
      const localRecords = [
        {
          id: 101,
          userId,
          vehicleId: 1,
          reminderTypeId: 'oil-change',
          odometer: 1000,
          date: new Date(),
          createdAt: new Date(),
        },
      ];
      const localTypes = [{ id: 'custom-1', userId, name: 'Custom', isCustom: true }];

      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue(localRecords);
      (reminderTypesTable.toArray as any).mockResolvedValue(localTypes);
      (getDocs as any).mockResolvedValue({ docs: [] }); // for types second pass

      const batchCommitMock = vi.fn();
      const batchSetMock = vi.fn();
      (writeBatch as any).mockReturnValue({
        set: batchSetMock,
        commit: batchCommitMock,
      });

      const result = await syncService.performInitialMigration();

      expect(result.success).toBe(true);
      expect(result.vehiclesMigrated).toBe(1);
      expect(result.recordsMigrated).toBe(1);
      expect(result.typesMigrated).toBe(1);
      expect(mockRunTransaction).toHaveBeenCalled();
      expect(mockVehicleTransaction.set).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId, revision: 1 }),
      );
      expect(vehiclesTable.update).toHaveBeenCalledWith(1, { syncRevision: 1 });
      expect(setDoc).toHaveBeenCalled();
      expect(batchCommitMock).toHaveBeenCalled();
      expect(batchSetMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          revision: 1,
          isDeleted: false,
          createOperationId: expect.stringContaining(`migration_${userId}_`),
          lastMutationRevision: 1,
        }),
      );
      expect(maintenanceRecordsTable.update).toHaveBeenCalledWith(101, { syncRevision: 1 });
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBe('true');
    });

    test('chunks more than 450 maintenance records into separate Firestore batches', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([
        { id: 1, userId, nickname: 'Car 1', createdAt: new Date() },
      ]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue(
        Array.from({ length: 451 }, (_, index) => ({
          id: index + 1,
          userId,
          vehicleId: 1,
          reminderTypeId: 'oil-change',
          date: new Date(),
          odometer: index,
          createdAt: new Date(),
        })),
      );
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (setDoc as any).mockResolvedValue(undefined);

      const commits = [vi.fn().mockResolvedValue(undefined), vi.fn().mockResolvedValue(undefined)];
      let batchIndex = 0;
      (writeBatch as any).mockImplementation(() => ({
        set: vi.fn(),
        commit: commits[batchIndex++],
      }));

      const result = await syncService.performInitialMigration();

      expect(result.success).toBe(true);
      expect(result.recordsMigrated).toBe(451);
      expect(writeBatch).toHaveBeenCalledTimes(2);
      expect(commits[0]).toHaveBeenCalledTimes(1);
      expect(commits[1]).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBe('true');
    });

    test('should migrate inspection data with string local vehicle IDs', async () => {
      const inspectionDate = new Date('2026-05-01T12:00:00Z');
      (vehiclesTable.toArray as any).mockResolvedValue([
        { id: 1, userId, nickname: 'Car 1', createdAt: new Date() },
      ]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([
        { userId, vehicleId: '1', checkedItems: { 'oil-level': true }, updatedAt: inspectionDate },
      ]);
      (inspectionLogsTable.toArray as any).mockResolvedValue([
        {
          id: 'log-1',
          userId,
          vehicleId: '1',
          vehicleName: 'Car 1',
          date: inspectionDate,
          itemCount: 1,
          totalItems: 14,
        },
      ]);
      (getDocs as any).mockResolvedValue({ docs: [] });

      await syncService.performInitialMigration();

      expect(setDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId,
          vehicleId: 'mock-id',
          checkedItems: { 'oil-level': true },
          isDeleted: false,
          updatedAt: inspectionDate,
        }),
        { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
      );
      expect(setDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId,
          vehicleId: 'mock-id',
          vehicleName: 'Car 1',
          date: inspectionDate,
          itemCount: 1,
          totalItems: 14,
        }),
      );
    });

    test('should handle vehicle migration failure and continue', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId, nickname: 'Fail' }]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);
      mockRunTransaction.mockRejectedValueOnce(new Error('Firestore Fail'));

      const result = await syncService.performInitialMigration();
      expect(result.success).toBe(false);
      expect(result.errors).toContain('Failed to migrate vehicle: Fail');
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBeNull();
    });

    test('should handle record migration failure', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId, nickname: 'Car' }]);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue([
        { id: 102, userId, vehicleId: 2 },
      ]); // ID mismatch
      (reminderTypesTable.toArray as any).mockResolvedValue([]);

      const result = await syncService.performInitialMigration();
      expect(result.errors).toContain('Failed to migrate record: vehicle ID not found');
    });

    test('should handle maintenance record migration error', async () => {
      const localVehicles = [{ id: 1, userId, nickname: 'Car' }];
      const localRecords = [{ id: 103, userId, vehicleId: 1, reminderTypeId: 'oil-change' }];
      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (maintenanceRecordsTable.toArray as any).mockResolvedValue(localRecords);
      (reminderTypesTable.toArray as any).mockResolvedValue([]);

      const batchSetMock = vi.fn().mockImplementation(() => {
        throw new Error('Batch Set Fail');
      });
      (writeBatch as any).mockReturnValue({
        set: batchSetMock,
        commit: vi.fn(),
      });

      const result = await syncService.performInitialMigration();
      expect(result.errors).toContain('Failed to migrate maintenance record');
    });

    test('should handle overall catch block', async () => {
      (vehiclesTable.toArray as any).mockRejectedValue(new Error('DB Error'));
      const result = await syncService.performInitialMigration();
      expect(result.success).toBe(false);
      expect(result.errors[0]).toContain('Migration failed: DB Error');
    });
  });

  test('clearLocalData deletes only records owned by the active account when no operations are pending', async () => {
    (reminderTypesTable.toArray as any).mockResolvedValue([
      { id: 'custom-1', userId, isCustom: true },
    ]);
    mockScopedCollection.delete.mockClear();
    await syncService.clearLocalData();
    expect(vehiclesTable.toCollection).toHaveBeenCalled();
    expect(maintenanceRecordsTable.toCollection).toHaveBeenCalled();
    expect(inspectionChecklistStatesTable.toCollection).toHaveBeenCalled();
    expect(inspectionLogsTable.toCollection).toHaveBeenCalled();
    expect(vehicleDocumentsTable.toCollection).toHaveBeenCalled();
    expect(reminderTypesTable.toCollection).toHaveBeenCalled();
    expect(oilChangesTable.toCollection).toHaveBeenCalled();
    expect(fuelRecordsTable.toCollection).toHaveBeenCalled();
    expect(partsTable.toCollection).toHaveBeenCalled();
    expect(mockScopedCollection.filter).toHaveBeenCalled();
    expect(mockScopedCollection.delete).toHaveBeenCalledTimes(9);
    expect(mockOutboxQuery.count).toHaveBeenCalled();
  });

  test('clearLocalData refuses to delete account data or identities while operations are pending', async () => {
    mockScopedCollection.delete.mockClear();
    mockIdentityQuery.delete.mockClear();
    mockOutboxQuery.count.mockResolvedValueOnce(2);

    await expect(syncService.clearLocalData()).rejects.toThrow(
      'Cannot clear the local cache while 2 sync operation(s) are pending.',
    );

    expect(mockScopedCollection.delete).not.toHaveBeenCalled();
    expect(mockIdentityQuery.delete).not.toHaveBeenCalled();
  });

  test("does not treat another account's local records as current-account data", async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: 'account-a' }]);
    (oilChangesTable.toArray as any).mockResolvedValue([]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (fuelRecordsTable.toArray as any).mockResolvedValue([]);
    (partsTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: true });

    const status = await syncService.checkSyncStatus();

    expect(status.hasLocalData).toBe(false);
    expect(status.hasUnclaimedLocalData).toBe(false);
  });

  test('clears only active-account rows and preserves other-account and unclaimed rows', async () => {
    await syncService.clearLocalData();

    const vehiclePredicate = (mockScopedCollection.filter as any).mock.calls[0][0];
    expect(vehiclePredicate({ userId })).toBe(true);
    expect(vehiclePredicate({ userId: 'account-a' })).toBe(false);
    expect(vehiclePredicate({ userId: 'local' })).toBe(false);
    expect(vehiclePredicate({})).toBe(false);
  });

  test('claims unclaimed rows only after explicit keep-local choice', async () => {
    const migration = vi.spyOn(syncService, 'performInitialMigration').mockResolvedValue({
      success: true,
    } as any);

    await syncService.handleDataConflict('keep-local');

    expect(mockScopedCollection.modify).toHaveBeenCalled();
    const claim = (mockScopedCollection.modify as any).mock.calls[0][0];
    const legacyRow = { userId: 'local' };
    claim(legacyRow);
    expect(legacyRow.userId).toBe(userId);
    expect(migration).toHaveBeenCalled();
  });

  test('does not claim unclaimed rows while account outbox operations are pending', async () => {
    const migration = vi.spyOn(syncService, 'performInitialMigration');
    mockOutboxQuery.count.mockResolvedValueOnce(1);

    await expect(syncService.handleDataConflict('keep-local')).rejects.toThrow(
      'Cannot claim local data while 1 sync operation(s) are pending; replay or reconcile them first.',
    );

    expect(mockScopedCollection.modify).not.toHaveBeenCalled();
    expect(migration).not.toHaveBeenCalled();
  });

  describe('downloadCloudDataToLocal', () => {
    test('should download cloud data and map IDs', async () => {
      const mockVehiclesSnapshot = {
        docs: [
          {
            id: 'cv1',
            data: () => ({
              nickname: 'Cloud Car',
              reminderIntervals: { ct1: { km: 6000, days: 180 }, invalid: { km: Number.NaN } },
              createdAt: { toDate: () => new Date() },
            }),
          },
        ],
      };
      const mockRecordsSnapshot = {
        docs: [
          {
            id: 'cr1',
            data: () => ({
              vehicleId: 'cv1',
              reminderTypeId: 'ct1',
              odometer: 5000,
              date: { toDate: () => new Date() },
            }),
          },
        ],
      };
      const mockTypesSnapshot = {
        docs: [{ id: 'ct1', data: () => ({ name: 'Custom', isCustom: true }) }],
      };

      (getDocs as any)
        .mockResolvedValueOnce(mockVehiclesSnapshot)
        .mockResolvedValueOnce(mockRecordsSnapshot)
        .mockResolvedValueOnce(mockTypesSnapshot)
        .mockResolvedValueOnce({
          docs: [
            { id: 'deleted-checklist', data: () => ({ vehicleId: 'cv1', isDeleted: true, checkedItems: { old: true } }) },
            { id: 'active-checklist', data: () => ({ vehicleId: 'cv1', isDeleted: false, checkedItems: { current: true }, updatedAt: { toDate: () => new Date('2026-12-27T00:00:00Z') } }) },
          ],
        })
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] });

      await syncService.downloadCloudDataToLocal();

      expect(vehiclesTable.toCollection).toHaveBeenCalled();
      // Cache replacement runs inside one Dexie read/write transaction.
      const localDbMock = await import('./localDb');
      expect((localDbMock.default as any).transaction).toHaveBeenCalled();
      expect(reminderTypesTable.add).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Custom' }),
      );
      const importedType = (reminderTypesTable.add as any).mock.calls[0][0];
      expect(importedType).not.toHaveProperty('id');
      expect(maintenanceRecordsTable.add).toHaveBeenCalledWith(
        expect.objectContaining({ reminderTypeId: '2' }),
      );
      expect(vehiclesTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          nickname: 'Cloud Car',
          reminderIntervals: { '2': { km: 6000, days: 180 } },
        }),
      );
      expect(maintenanceRecordsTable.add).toHaveBeenCalledWith(
        expect.objectContaining({ odometer: 5000 }),
      );
      expect(inspectionChecklistStatesTable.put).toHaveBeenCalledTimes(1);
      expect(inspectionChecklistStatesTable.put).toHaveBeenCalledWith(
        expect.objectContaining({ checkedItems: { current: true } }),
      );
    });

    test('fetches cloud snapshots before acquiring the exclusive IndexedDB lock', async () => {
      const lockRequest = vi.fn(
        async (
          _name: string,
          _options: { mode: 'shared' | 'exclusive' },
          callback: () => Promise<unknown>,
        ) => callback(),
      );
      vi.stubGlobal('navigator', { locks: { request: lockRequest } });

      let resolveFetch!: (snapshot: { docs: never[] }) => void;
      (getDocs as any).mockReturnValue(
        new Promise<{ docs: never[] }>((resolve) => {
          resolveFetch = resolve;
        }),
      );

      try {
        const download = syncService.downloadCloudDataToLocal();
        await Promise.resolve();

        expect(getDocs).toHaveBeenCalledTimes(9);
        expect(lockRequest).not.toHaveBeenCalled();

        resolveFetch({ docs: [] });
        await download;

        expect(lockRequest).toHaveBeenCalledTimes(1);
        expect(lockRequest).toHaveBeenCalledWith(
          'oil-reminder:indexeddb-coordination',
          { mode: 'exclusive' },
          expect.any(Function),
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });

    test('should handle download error', async () => {
      (getDocs as any).mockRejectedValue(new Error('Cloud Fail'));
      await expect(syncService.downloadCloudDataToLocal()).rejects.toThrow('Cloud Fail');
    });
  });

  describe('handleDataConflict', () => {
    test('should handle keep-local', async () => {
      const spy = vi.spyOn(syncService, 'performInitialMigration').mockResolvedValue({
        success: true,
      } as any);
      await syncService.handleDataConflict('keep-local');
      expect(spy).toHaveBeenCalled();
    });

    test('should handle keep-cloud and mark completion only after download succeeds', async () => {
      const spy = vi.spyOn(syncService, 'downloadCloudDataToLocal').mockResolvedValue();
      await syncService.handleDataConflict('keep-cloud');
      expect(spy).toHaveBeenCalled();
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBe('true');
    });

    test('should preserve unclaimed rows and keep the claim choice available after keep-cloud', async () => {
      (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: 'local' }]);
      const download = vi.spyOn(syncService, 'downloadCloudDataToLocal').mockResolvedValue();

      await syncService.handleDataConflict('keep-cloud');

      expect(download).toHaveBeenCalled();
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBeNull();
    });

    test('should not mark keep-local complete when migration has errors', async () => {
      vi.spyOn(syncService, 'performInitialMigration').mockResolvedValue({
        success: false,
        errors: ['write failed'],
      } as any);
      await expect(syncService.handleDataConflict('keep-local')).rejects.toThrow(
        'Local migration incomplete: write failed',
      );
      expect(localStorage.getItem(`migration_completed_${userId}`)).toBeNull();
    });

    test('rejects merge while related records cannot be reconciled safely', async () => {
      await expect(syncService.handleDataConflict('merge')).rejects.toThrow(
        'Merge is unavailable until all related records can be reconciled safely.',
      );
    });
  });

  describe('Smart Merge', () => {
    test('should merge existing vehicles by nickname', async () => {
      const localVehicles = [{ userId, nickname: 'Car', updatedAt: new Date(2000, 1, 2) }];
      const cloudVehicles = {
        docs: [
          {
            id: 'cv1',
            data: () => ({ nickname: 'Car', updatedAt: { toDate: () => new Date(2000, 1, 1) } }),
          },
        ],
      };

      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (getDocs as any).mockResolvedValue(cloudVehicles);

      await expect(syncService.handleDataConflict('merge')).rejects.toThrow(
        'Merge is unavailable until all related records can be reconciled safely.',
      );
      expect(setDoc).not.toHaveBeenCalled();
    });

    test('should create new cloud vehicles for unique local ones', async () => {
      const localVehicles = [{ userId, nickname: 'Unique', updatedAt: new Date() }];
      const cloudVehicles = { docs: [] };

      (vehiclesTable.toArray as any).mockResolvedValue(localVehicles);
      (getDocs as any).mockResolvedValue(cloudVehicles);

      await expect(syncService.handleDataConflict('merge')).rejects.toThrow(
        'Merge is unavailable until all related records can be reconciled safely.',
      );
      expect(setDoc).not.toHaveBeenCalled();
    });
  });
});

describe('performUserSignInSync', () => {
  const mockUser = { uid: 'u1' } as any;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockOutboxQuery.count.mockResolvedValue(0);
    (vehiclesTable.toArray as any).mockResolvedValue([]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    (setDoc as any).mockResolvedValue(undefined);
  });

  test('should return needsUserInput: false if migration completed', async () => {
    localStorage.setItem(`migration_completed_${mockUser.uid}`, 'true');
    (vehiclesTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: true });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(false);
    expect(getDocs).not.toHaveBeenCalled();
    // Check for unclaimed legacy rows before trusting the old completion flag.
    expect(vehiclesTable.toArray).toHaveBeenCalled();
  });

  test('does not let pending account outbox work block a completed returning-account migration', async () => {
    localStorage.setItem(`migration_completed_${mockUser.uid}`, 'true');
    (vehiclesTable.toArray as any).mockResolvedValue([{ id: 1, userId: mockUser.uid }]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (reminderTypesTable.toArray as any).mockResolvedValue([]);
    (inspectionChecklistStatesTable.toArray as any).mockResolvedValue([]);
    (inspectionLogsTable.toArray as any).mockResolvedValue([]);
    (vehicleDocumentsTable.toArray as any).mockResolvedValue([]);
    mockOutboxQuery.count.mockResolvedValue(1);

    const result = await performUserSignInSync(mockUser);

    expect(result.needsUserInput).toBe(false);
    // No ownership claim is needed because all sync-supported rows are already
    // account-owned; pending outbox intent must remain eligible for replay.
    expect(mockOutboxQuery.count).not.toHaveBeenCalled();
    expect(mockScopedCollection.modify).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
  });

  test('should download if no local data but has cloud data', async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: false, docs: [] });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(false);
    expect(vehiclesTable.toCollection).toHaveBeenCalled();
  });

  test('should ask before claiming legacy local data even when cloud is empty', async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([{ nickname: 'Car', userId: 'local' }]);
    (maintenanceRecordsTable.toArray as any).mockResolvedValue([]);
    (getDocs as any).mockResolvedValue({ empty: true });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(true);
    expect(result.syncStatus?.hasUnclaimedLocalData).toBe(true);
    expect(result.migrationResult).toBeUndefined();
    expect(localStorage.getItem(`migration_completed_${mockUser.uid}`)).toBeNull();
  });

  test('should return needsUserInput: true if both exist', async () => {
    (vehiclesTable.toArray as any).mockResolvedValue([{ nickname: 'Car' }]);
    (getDocs as any).mockResolvedValue({ empty: false });

    const result = await performUserSignInSync(mockUser);
    expect(result.needsUserInput).toBe(true);
  });
});
