import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const mockSubscribe = vi.hoisted(() => vi.fn());
const mockTable = vi.hoisted(() => {
  const table: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['where', 'equals', 'and', 'toCollection', 'filter', 'orderBy', 'reverse']) {
    table[method] = vi.fn(() => table);
  }
  table.toArray = vi.fn().mockResolvedValue([]);
  table.add = vi.fn().mockResolvedValue(1);
  table.update = vi.fn().mockResolvedValue(1);
  table.delete = vi.fn().mockResolvedValue(undefined);
  table.get = vi.fn().mockResolvedValue(null);
  return table;
});
const mockReminderTypesTable = vi.hoisted(() => ({
  toArray: vi.fn().mockResolvedValue([]),
  toCollection: vi.fn(() => ({
    filter: vi.fn(() => ({ delete: vi.fn().mockResolvedValue(0) })),
  })),
}));
const mockIdentityQuery = vi.hoisted(() => ({
  first: vi.fn().mockResolvedValue(undefined),
  toArray: vi.fn().mockResolvedValue([]),
}));
const mockIdentityTable = vi.hoisted(() => ({
  add: vi.fn().mockResolvedValue(1),
  where: vi.fn(() => ({
    equals: vi.fn(() => mockIdentityQuery),
  })),
}));
const mockOutboxQuery = vi.hoisted(() => ({
  between: vi.fn().mockReturnThis(),
  equals: vi.fn().mockReturnThis(),
  filter: vi.fn().mockReturnThis(),
  toArray: vi.fn().mockResolvedValue([]),
}));
const mockOutboxTable = vi.hoisted(() => ({
  add: vi.fn().mockResolvedValue(1),
  where: vi.fn(() => mockOutboxQuery),
}));
const mockReceiptPhotoJobsTable = vi.hoisted(() => ({
  where: vi.fn(() => ({
    equals: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })),
  })),
}));
const mockTransaction = vi.hoisted(() =>
  vi.fn(async (_mode: string, _tables: unknown[], callback: () => Promise<void>) => callback()),
);

vi.mock('dexie', () => ({
  liveQuery: vi.fn((producer: () => unknown) => {
    producer();
    return { subscribe: mockSubscribe };
  }),
}));

vi.mock('../localDb', () => ({
  vehiclesTable: mockTable,
  oilChangesTable: mockTable,
  maintenanceRecordsTable: mockTable,
  reminderTypesTable: mockReminderTypesTable,
  inspectionChecklistStatesTable: mockTable,
  inspectionLogsTable: mockTable,
  vehicleDocumentsTable: mockTable,
  fuelRecordsTable: mockTable,
  partsTable: mockTable,
  receiptPhotosTable: mockTable,
  receiptPhotoJobsTable: mockReceiptPhotoJobsTable,
  syncIdentityMapTable: mockIdentityTable,
  syncOutboxTable: mockOutboxTable,
  default: { transaction: mockTransaction },
}));

import { IndexedDBVehicleProvider } from './IndexedDBVehicleProvider';

describe('IndexedDBVehicleProvider', () => {
  let provider: IndexedDBVehicleProvider;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSubscribe.mockReturnValue({ unsubscribe: vi.fn() });
    mockTable.toArray.mockResolvedValue([]);
    mockReminderTypesTable.toArray.mockResolvedValue([]);
    mockTable.get.mockResolvedValue(null);
    mockIdentityQuery.first.mockResolvedValue(undefined);
    mockIdentityQuery.toArray.mockResolvedValue([]);
    mockIdentityTable.add.mockResolvedValue(1);
    mockOutboxTable.add.mockResolvedValue(1);
    mockOutboxQuery.toArray.mockResolvedValue([]);
    mockTransaction.mockImplementation(async (_mode, _tables, callback) => callback());
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    provider = new IndexedDBVehicleProvider();
  });

  afterEach(() => consoleErrorSpy.mockRestore());

  describe('getVehicles', () => {
    test('subscribes to live query and returns unsubscribe function', () => {
      const unsubscribe = provider.getVehicles(vi.fn());
      expect(mockSubscribe).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    test('unsubscribe function calls subscription.unsubscribe', () => {
      const mockUnsub = vi.fn();
      mockSubscribe.mockReturnValue({ unsubscribe: mockUnsub });
      const unsubscribe = provider.getVehicles(vi.fn());
      unsubscribe();
      expect(mockUnsub).toHaveBeenCalled();
    });

    test('maps live query vehicles with string IDs', () => {
      const onUpdate = vi.fn();
      provider.getVehicles(onUpdate);
      const handlers = mockSubscribe.mock.calls[0][0];
      handlers.next([
        {
          id: 5,
          userId: 'local',
          nickname: 'Civic',
          model: 'Honda',
          year: 2020,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-02'),
        },
      ]);
      expect(onUpdate).toHaveBeenCalledWith([
        expect.objectContaining({
          id: '5',
          userId: 'local',
          nickname: 'Civic',
          model: 'Honda',
          year: 2020,
        }),
      ]);
    });

    test('logs live query errors', () => {
      provider.getVehicles(vi.fn());
      mockSubscribe.mock.calls[0][0].error(new Error('Vehicle live query failed'));
      expect(consoleErrorSpy).toHaveBeenCalledWith('Error observing vehicles:', expect.any(Error));
    });
  });

  describe('addVehicle', () => {
    test('stores the active account scope', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      await provider.addVehicle({ nickname: 'My Car' });
      expect(mockTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          nickname: 'My Car',
          userId: 'account-a',
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        }),
      );
    });

    test('atomically creates account identity and immutable create intent', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      await provider.addVehicle({ nickname: 'My Car' });

      expect(mockTransaction).toHaveBeenCalledWith(
        'rw',
        expect.arrayContaining([mockIdentityTable, mockOutboxTable]),
        expect.any(Function),
      );
      expect(mockIdentityTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'account-a',
          entityType: 'vehicle',
          localId: '1',
          remoteId: expect.any(String),
        }),
      );
      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'account-a',
          entityType: 'vehicle',
          localId: '1',
          operationType: 'create',
          status: 'pending',
          payload: expect.objectContaining({ nickname: 'My Car', userId: 'account-a' }),
        }),
      );
    });
  });

  describe('updateVehicle', () => {
    test('updates only a vehicle owned by the active account', async () => {
      mockTable.get.mockResolvedValue({ id: 5, userId: 'local' });
      await provider.updateVehicle('5', { nickname: 'Updated Name' });
      expect(mockTable.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          nickname: 'Updated Name',
          updatedAt: expect.any(Date),
        }),
      );
    });

    test('atomically enqueues a full update snapshot for a mapped account vehicle', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Old name',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      mockIdentityQuery.first.mockResolvedValue({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '5',
        remoteId: 'cloud-vehicle-5',
      });

      await provider.updateVehicle('5', { nickname: 'Updated Name' });

      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'account-a',
          entityType: 'vehicle',
          localId: '5',
          remoteId: 'cloud-vehicle-5',
          operationType: 'update',
          payload: expect.objectContaining({ nickname: 'Updated Name' }),
          baseRevision: 0,
          dependsOnOperationIds: [],
        }),
      );
      expect(mockTable.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          nickname: 'Updated Name',
        }),
      );
    });

    test('projects base revision across earlier queued Vehicle updates', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Existing vehicle',
        syncRevision: 7,
      });
      mockIdentityQuery.first.mockResolvedValue({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '5',
        remoteId: 'cloud-vehicle-5',
      });
      mockOutboxQuery.toArray.mockResolvedValue([
        { operationId: 'vehicle-update-8', operationType: 'update', status: 'pending' },
        { operationId: 'vehicle-update-9', operationType: 'update', status: 'inFlight' },
      ]);

      await provider.updateVehicle('5', { nickname: 'Queued third update' });

      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          baseRevision: 9,
          dependsOnOperationIds: ['vehicle-update-8', 'vehicle-update-9'],
        }),
      );
    });

    test('depends on an earlier pending create and uses its resulting revision', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'New vehicle',
      });
      mockIdentityQuery.first.mockResolvedValue({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '5',
        remoteId: 'cloud-vehicle-5',
      });
      mockOutboxQuery.toArray.mockResolvedValue([
        {
          operationId: 'create-vehicle-5',
          operationType: 'create',
          status: 'pending',
        },
      ]);

      await provider.updateVehicle('5', { nickname: 'Updated new vehicle' });

      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          operationType: 'update',
          baseRevision: 1,
          dependsOnOperationIds: ['create-vehicle-5'],
        }),
      );
    });

    test('refuses account update without remote identity instead of risking duplicate cloud data', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({ id: 5, userId: 'account-a', nickname: 'Existing' });

      await expect(provider.updateVehicle('5', { nickname: 'Changed' })).rejects.toThrow(
        'has no remote identity',
      );
      expect(mockTable.update).not.toHaveBeenCalled();
      expect(mockOutboxTable.add).not.toHaveBeenCalled();
    });

    test('fails closed when a custom reminder interval has no remote identity', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Existing',
        reminderIntervals: { 'custom-brakes': { km: 12000 } },
      });
      mockReminderTypesTable.toArray.mockResolvedValue([
        { id: 'custom-brakes', isCustom: true, userId: 'account-a' },
      ]);
      mockIdentityQuery.toArray.mockResolvedValue([]);

      await expect(provider.updateVehicle('5', { nickname: 'Changed' })).rejects.toThrow(
        'has no remote identity',
      );
      expect(mockOutboxTable.add).not.toHaveBeenCalled();
      expect(mockTable.update).not.toHaveBeenCalled();
    });

    test('updates odometer when a cloud-created custom type has no local mapping yet', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Existing',
        reminderIntervals: { 'cloud-custom-brakes': { km: 12000 } },
      });
      mockReminderTypesTable.toArray.mockResolvedValue([]);
      mockIdentityQuery.toArray.mockResolvedValue([]);
      mockIdentityQuery.first.mockResolvedValue({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '5',
        remoteId: 'cloud-vehicle-5',
      });

      await provider.updateVehicle('5', { currentOdometer: 42000 });

      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            currentOdometer: 42000,
            reminderIntervals: { 'cloud-custom-brakes': { km: 12000 } },
          }),
        }),
      );
      expect(mockTable.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({ currentOdometer: 42000 }),
      );
    });

    test('keeps a mapped custom type interval keyed by its canonical remote ID', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Existing',
        reminderIntervals: { 'cloud-brakes-id': { km: 12000 } },
      });
      mockReminderTypesTable.toArray.mockResolvedValue([
        { id: 'local-brakes-id', isCustom: true, userId: 'account-a' },
      ]);
      mockIdentityQuery.toArray.mockResolvedValue([
        {
          entityType: 'reminderType',
          localId: 'local-brakes-id',
          remoteId: 'cloud-brakes-id',
        },
      ]);
      mockIdentityQuery.first.mockResolvedValue({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '5',
        remoteId: 'cloud-vehicle-5',
      });

      await provider.updateVehicle('5', { currentOdometer: 42000 });

      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            reminderIntervals: { 'cloud-brakes-id': { km: 12000 } },
          }),
        }),
      );
    });

    test('translates mapped custom reminder interval IDs to remote IDs', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Existing',
        reminderIntervals: { 'custom-brakes': { km: 12000 } },
      });
      mockReminderTypesTable.toArray.mockResolvedValue([
        { id: 'custom-brakes', isCustom: true, userId: 'account-a' },
      ]);
      mockIdentityQuery.toArray.mockResolvedValue([
        {
          entityType: 'reminderType',
          localId: 'custom-brakes',
          remoteId: 'legacy_account-a_reminderType_custom-brakes',
        },
      ]);
      mockIdentityQuery.first.mockResolvedValue({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '5',
        remoteId: 'cloud-vehicle-5',
      });

      await provider.updateVehicle('5', { nickname: 'Changed' });

      expect(mockOutboxTable.add).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            reminderIntervals: { 'legacy_account-a_reminderType_custom-brakes': { km: 12000 } },
          }),
        }),
      );
    });

    test('does not update another account vehicle', async () => {
      provider = new IndexedDBVehicleProvider('account-b');
      mockTable.get.mockResolvedValue({ id: 5, userId: 'account-a' });
      await provider.updateVehicle('5', { nickname: 'Should not change' });
      expect(mockTable.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteVehicle', () => {
    test('rejects invalid vehicle IDs', async () => {
      await expect(provider.deleteVehicle('invalid')).rejects.toThrow('Invalid vehicle ID');
      expect(mockTransaction).not.toHaveBeenCalled();
    });

    test('does nothing if vehicle not found', async () => {
      mockTable.get.mockResolvedValue(null);
      await provider.deleteVehicle('5');
      expect(mockTable.delete).not.toHaveBeenCalled();
    });

    test('deletes an unclaimed account-scoped legacy Vehicle locally without cloud identity', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({
        id: 5,
        userId: 'account-a',
        nickname: 'Legacy local car',
      });
      mockIdentityQuery.first.mockResolvedValue(undefined);
      mockOutboxQuery.toArray.mockResolvedValue([]);

      await expect(provider.deleteVehicle('5')).resolves.toBeUndefined();

      expect(mockOutboxTable.add).not.toHaveBeenCalled();
      expect(mockTable.delete).toHaveBeenCalledWith(5);
    });

    test('refuses local-only deletion if durable Vehicle operations exist without identity', async () => {
      provider = new IndexedDBVehicleProvider('account-a');
      mockTable.get.mockResolvedValue({ id: 5, userId: 'account-a' });
      mockIdentityQuery.first.mockResolvedValue(undefined);
      mockOutboxQuery.toArray.mockResolvedValue([
        { operationId: 'pending-op', status: 'pending', operationType: 'create' },
      ]);

      await expect(provider.deleteVehicle('5')).rejects.toThrow(
        'pending sync operations but no remote identity',
      );
      expect(mockTable.delete).not.toHaveBeenCalledWith(5);
    });

    test('cascades dependent records inside one transaction', async () => {
      mockTable.get.mockResolvedValue({ id: 5, userId: 'local' });
      await provider.deleteVehicle('5');
      expect(mockTransaction).toHaveBeenCalledWith(
        'rw',
        expect.arrayContaining([mockReceiptPhotoJobsTable]),
        expect.any(Function),
      );
      expect(mockTable.where).toHaveBeenCalledWith('vehicleId');
      expect(mockTable.delete).toHaveBeenCalled();
    });

    test('deletes receipt blobs only when no remaining records reference them', async () => {
      mockTable.get.mockResolvedValue({ id: 5, userId: 'local' });
      mockTable.toArray.mockResolvedValue([
        { id: 10, userId: 'local', receiptPhotos: [{ id: 'orphan-photo', size: 100 }] },
      ]);

      await provider.deleteVehicle('5');

      expect(mockTable.delete).toHaveBeenCalledWith('orphan-photo');
    });

    test('does not delete another account vehicle', async () => {
      provider = new IndexedDBVehicleProvider('account-b');
      mockTable.get.mockResolvedValue({ id: 5, userId: 'account-a' });
      await provider.deleteVehicle('5');
      expect(mockTable.delete).not.toHaveBeenCalled();
    });
  });
});
