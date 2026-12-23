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
  reminderTypesTable: mockTable,
  inspectionChecklistStatesTable: mockTable,
  inspectionLogsTable: mockTable,
  vehicleDocumentsTable: mockTable,
  fuelRecordsTable: mockTable,
  partsTable: mockTable,
  receiptPhotosTable: mockTable,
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
    mockTable.get.mockResolvedValue(null);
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
      handlers.next([{
        id: 5,
        userId: 'local',
        nickname: 'Civic',
        model: 'Honda',
        year: 2020,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-02'),
      }]);
      expect(onUpdate).toHaveBeenCalledWith([
        expect.objectContaining({ id: '5', userId: 'local', nickname: 'Civic', model: 'Honda', year: 2020 }),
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
      expect(mockTable.add).toHaveBeenCalledWith(expect.objectContaining({
        nickname: 'My Car',
        userId: 'account-a',
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      }));
    });
  });

  describe('updateVehicle', () => {
    test('updates only a vehicle owned by the active account', async () => {
      mockTable.get.mockResolvedValue({ id: 5, userId: 'local' });
      await provider.updateVehicle('5', { nickname: 'Updated Name' });
      expect(mockTable.update).toHaveBeenCalledWith(5, expect.objectContaining({
        nickname: 'Updated Name',
        updatedAt: expect.any(Date),
      }));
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

    test('cascades dependent records inside one transaction', async () => {
      mockTable.get.mockResolvedValue({ id: 5, userId: 'local' });
      await provider.deleteVehicle('5');
      expect(mockTransaction).toHaveBeenCalledWith('rw', expect.any(Array), expect.any(Function));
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
