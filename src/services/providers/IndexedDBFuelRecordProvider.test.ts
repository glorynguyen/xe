import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const fuelRecordsTable = {
    get: vi.fn(),
    add: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const vehiclesTable = { get: vi.fn() };
  const syncIdentityMapTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  const syncOutboxTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  const identityQuery = {
    equals: vi.fn().mockReturnThis(),
    first: vi.fn(),
  };
  const outboxQuery = {
    between: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    toArray: vi.fn(),
  };
  syncIdentityMapTable.where.mockReturnValue(identityQuery);
  syncOutboxTable.where.mockReturnValue(outboxQuery);
  const localDb = {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => unknown) => callback()),
  };
  return {
    fuelRecordsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable,
    identityQuery, outboxQuery, localDb,
  };
});

vi.mock('../localDb', () => ({
  default: mocks.localDb,
  fuelRecordsTable: mocks.fuelRecordsTable,
  vehiclesTable: mocks.vehiclesTable,
  syncIdentityMapTable: mocks.syncIdentityMapTable,
  syncOutboxTable: mocks.syncOutboxTable,
}));

import { IndexedDBFuelRecordProvider } from './IndexedDBFuelRecordProvider';

describe('IndexedDBFuelRecordProvider authenticated outbox writes', () => {
  let provider: IndexedDBFuelRecordProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn()
        .mockReturnValueOnce('fuel-local-id')
        .mockReturnValueOnce('fuel-create-operation')
        .mockReturnValueOnce('fuel-delete-operation'),
    });
    provider = new IndexedDBFuelRecordProvider('account-1');
    mocks.vehiclesTable.get.mockResolvedValue({
      id: 7, userId: 'account-1', lifecycle: 'active',
    });
    mocks.identityQuery.first.mockImplementation(async () => {
      const key = mocks.identityQuery.equals.mock.calls.at(-1)?.[0] as unknown[] | undefined;
      return key?.[1] === 'vehicle'
        ? { remoteId: 'remote-vehicle-7' }
        : { remoteId: 'remote-fuel-id' };
    });
    mocks.outboxQuery.toArray.mockResolvedValue([
      { operationId: 'vehicle-create', operationType: 'create', status: 'pending' },
      { operationId: 'old-ack', operationType: 'update', status: 'acknowledged' },
    ]);
    mocks.fuelRecordsTable.get.mockResolvedValue({
      id: 'fuel-local-id', vehicleId: '7', userId: 'account-1',
      date: new Date('2026-01-01'), odometer: 1000, liters: 20,
      fullTank: true, createdAt: new Date('2026-01-01'),
    });
  });

  test('creates local row, identity and outbox intent in one transaction', async () => {
    const date = new Date('2026-02-01');
    await provider.addFuelRecord({
      vehicleId: '7', date, odometer: 1200, liters: 30,
      totalCost: 50, fullTank: true, notes: 'commute',
    });

    expect(mocks.localDb.transaction).toHaveBeenCalledWith(
      'rw',
      expect.arrayContaining([
        mocks.fuelRecordsTable, mocks.vehiclesTable,
        mocks.syncIdentityMapTable, mocks.syncOutboxTable,
      ]),
      expect.any(Function),
    );
    expect(mocks.fuelRecordsTable.add).toHaveBeenCalledWith(expect.objectContaining({
      id: 'fuel-local-id', userId: 'account-1', vehicleId: '7', date,
    }));
    expect(mocks.syncIdentityMapTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'fuelRecord', localId: 'fuel-local-id', remoteId: 'fuel-local-id',
    }));
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'fuelRecord', operationType: 'create',
      payload: expect.objectContaining({ vehicleId: 'remote-vehicle-7', userId: 'account-1' }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
  });

  test('deletes locally and queues an idempotent delete after prior operations', async () => {
    mocks.outboxQuery.toArray
      .mockResolvedValueOnce([{ operationId: 'vehicle-delete', operationType: 'delete', status: 'pending' }])
      .mockResolvedValueOnce([{ operationId: 'fuel-create', status: 'pending' }]);

    await provider.deleteFuelRecord('fuel-local-id');

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'fuelRecord', operationType: 'delete',
      remoteId: 'remote-fuel-id',
      payload: { vehicleId: 'remote-vehicle-7' },
      dependsOnOperationIds: ['vehicle-delete', 'fuel-create'],
    }));
    expect(mocks.fuelRecordsTable.delete).toHaveBeenCalledWith('fuel-local-id');
  });

  test('refuses create for a missing or foreign Vehicle', async () => {
    mocks.vehiclesTable.get.mockResolvedValueOnce(undefined);
    await expect(provider.addFuelRecord({
      vehicleId: '7', date: new Date(), odometer: 1, liters: 1, fullTank: false,
    })).rejects.toThrow('active Vehicle owned by this account');

    mocks.vehiclesTable.get.mockResolvedValueOnce({ id: 7, userId: 'another-account' });
    await expect(provider.addFuelRecord({
      vehicleId: '7', date: new Date(), odometer: 1, liters: 1, fullTank: false,
    })).rejects.toThrow('active Vehicle owned by this account');
  });

  test('refuses a create when the parent has no remote identity or is deleting', async () => {
    mocks.identityQuery.first.mockResolvedValueOnce(undefined);
    await expect(provider.addFuelRecord({
      vehicleId: '7', date: new Date(), odometer: 1, liters: 1, fullTank: false,
    })).rejects.toThrow('no persisted remote identity');

    mocks.vehiclesTable.get.mockResolvedValueOnce({
      id: 7, userId: 'account-1', lifecycle: 'deleting',
    });
    await expect(provider.addFuelRecord({
      vehicleId: '7', date: new Date(), odometer: 1, liters: 1, fullTank: false,
    })).rejects.toThrow('active Vehicle owned by this account');
  });

  test('uses local-only writes while signed out', async () => {
    const localProvider = new IndexedDBFuelRecordProvider('local');
    await localProvider.addFuelRecord({
      vehicleId: '7', date: new Date(), odometer: 1, liters: 1, fullTank: false,
    });
    expect(mocks.fuelRecordsTable.add).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'local',
    }));
    expect(mocks.localDb.transaction).not.toHaveBeenCalled();
  });
});
