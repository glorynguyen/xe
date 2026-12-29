import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const oilChangesTable = {
    where: vi.fn(),
    toArray: vi.fn().mockResolvedValue([]),
    get: vi.fn(),
    add: vi.fn().mockResolvedValue(9),
    update: vi.fn().mockResolvedValue(1),
    put: vi.fn().mockResolvedValue(1),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const vehiclesTable = { get: vi.fn() };
  const syncIdentityMapTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  const syncOutboxTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  const identityQuery = {
    equals: vi.fn().mockReturnThis(),
    first: vi.fn(),
  };

  let outboxPredicate: ((entry: any) => boolean) | undefined;
  const outboxQuery = {
    between: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    filter: vi.fn((predicate: (entry: any) => boolean) => {
      outboxPredicate = predicate;
      return outboxQuery;
    }),
    toArray: vi.fn(async () => [
      { operationId: 'vehicle-create', entityType: 'vehicle', localId: '7', operationType: 'create', status: 'pending' },
      { operationId: 'oil-create', entityType: 'oilChange', localId: '9', operationType: 'create', status: 'pending' },
    ].filter((entry) => !outboxPredicate || outboxPredicate(entry))),
  };
  const readQuery = {
    equals: vi.fn().mockReturnThis(),
    and: vi.fn().mockReturnThis(),
    reverse: vi.fn().mockReturnThis(),
    sortBy: vi.fn().mockResolvedValue([]),
    toArray: vi.fn().mockResolvedValue([]),
  };
  oilChangesTable.where.mockReturnValue(readQuery);
  syncIdentityMapTable.where.mockReturnValue(identityQuery);
  syncOutboxTable.where.mockReturnValue(outboxQuery);
  const localDb = {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => unknown) => callback()),
  };
  const liveQuery = vi.fn((query: () => Promise<unknown>) => ({
    subscribe: (observer: { next: (value: unknown) => void; error?: (error: unknown) => void }) => {
      void query().then(observer.next).catch((error) => observer.error?.(error));
      return { unsubscribe: vi.fn() };
    },
  }));
  return {
    oilChangesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable,
    identityQuery, outboxQuery, readQuery, localDb, liveQuery,
  };
});

vi.mock('dexie', () => ({ liveQuery: mocks.liveQuery }));
vi.mock('../localDb', () => ({
  default: mocks.localDb,
  oilChangesTable: mocks.oilChangesTable,
  vehiclesTable: mocks.vehiclesTable,
  syncIdentityMapTable: mocks.syncIdentityMapTable,
  syncOutboxTable: mocks.syncOutboxTable,
}));

import { IndexedDBOilChangeProvider } from './IndexedDBOilChangeProvider';

describe('IndexedDBOilChangeProvider', () => {
  let provider: IndexedDBOilChangeProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    let id = 0;
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn(() => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`),
    });
    provider = new IndexedDBOilChangeProvider('account-1');
    mocks.vehiclesTable.get.mockResolvedValue({
      id: 7, userId: 'account-1', lifecycle: 'active',
    });
    mocks.identityQuery.first.mockImplementation(async () => {
      const key = mocks.identityQuery.equals.mock.calls.at(-1)?.[0] as unknown[] | undefined;
      return key?.[1] === 'vehicle'
        ? { remoteId: 'remote-vehicle-7' }
        : { remoteId: 'remote-oil-9', remoteRevision: 1 };
    });
    mocks.readQuery.toArray.mockResolvedValue([]);
    mocks.oilChangesTable.toArray.mockResolvedValue([]);
    mocks.oilChangesTable.get.mockResolvedValue({
      id: 9,
      userId: 'account-1',
      vehicleId: 7,
      date: new Date('2026-01-01'),
      odometer: 1000,
      notes: 'Initial',
      syncRevision: 1,
      createdAt: new Date('2026-01-01'),
    });
  });

  test('observes Dexie Oil Changes and formats numeric IDs for the UI', async () => {
    mocks.oilChangesTable.toArray.mockResolvedValue([{
      id: 9, userId: 'account-1', vehicleId: 7,
      date: new Date('2026-01-01'), odometer: 1000, createdAt: new Date('2026-01-01'),
    }]);
    const onUpdate = vi.fn();
    const stop = provider.getOilChanges(onUpdate, '7');
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledWith([
      expect.objectContaining({ id: '9', vehicleId: '7', userId: 'account-1' }),
    ]));
    expect(stop).toBeTypeOf('function');
  });

  test('creates legacy Oil Change with identity and outbox in one transaction', async () => {
    await provider.addOilChange({
      vehicleId: '7',
      date: new Date('2026-02-01'),
      odometer: 12000,
      notes: 'Oil change',
    });

    expect(mocks.localDb.transaction).toHaveBeenCalled();
    expect(mocks.oilChangesTable.add).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'account-1', vehicleId: 7, syncRevision: 1,
    }));
    expect(mocks.syncIdentityMapTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'oilChange', localId: '9', remoteId: expect.stringMatching(/^legacy_account-1_oilChange_[0-9a-f-]{36}$/),
    }));
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'oilChange',
      operationType: 'create',
      baseRevision: 0,
      payload: expect.objectContaining({ vehicleId: 'remote-vehicle-7', odometer: 12000 }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
  });

  test('uses different remote IDs for the same numeric local ID on separate devices', async () => {
    const secondDevice = new IndexedDBOilChangeProvider('account-1');
    const data = {
      vehicleId: '7',
      date: new Date('2026-02-01'),
      odometer: 12000,
    };
    await provider.addOilChange(data);
    await secondDevice.addOilChange(data);

    const remoteIds = mocks.syncIdentityMapTable.add.mock.calls.map(
      ([entry]) => entry.remoteId,
    );
    expect(remoteIds).toHaveLength(2);
    expect(new Set(remoteIds).size).toBe(2);
    expect(remoteIds.every((id) => id.startsWith('legacy_account-1_oilChange_'))).toBe(true);
  });

  test('queues revisioned updates and refuses Vehicle reparenting', async () => {
    await provider.updateOilChange('9', {
      date: new Date('2026-02-01'),
      odometer: 1500,
      notes: 'Updated',
    });
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'oilChange',
      operationType: 'update',
      baseRevision: 1,
      payload: expect.objectContaining({ odometer: 1500 }),
      dependsOnOperationIds: expect.arrayContaining(['vehicle-create', 'oil-create']),
    }));
    expect(mocks.oilChangesTable.put).toHaveBeenCalledWith(expect.objectContaining({
      id: 9, syncRevision: 2, odometer: 1500,
    }));

    await expect(provider.updateOilChange('9', { vehicleId: '8' }))
      .rejects.toThrow('Vehicle reference is immutable');
  });

  test('queues tombstone delete after prior operations', async () => {
    await provider.deleteOilChange('9');
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'oilChange',
      operationType: 'delete',
      baseRevision: 1,
      payload: { vehicleId: 'remote-vehicle-7' },
      dependsOnOperationIds: expect.arrayContaining(['vehicle-create', 'oil-create']),
    }));
    expect(mocks.oilChangesTable.delete).toHaveBeenCalledWith(9);
  });

  test('uses local-only storage while signed out', async () => {
    const localProvider = new IndexedDBOilChangeProvider('local');
    await localProvider.addOilChange({
      vehicleId: '7',
      date: new Date(),
      odometer: 1,
    });
    expect(mocks.oilChangesTable.add).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'local', vehicleId: 7,
    }));
    expect(mocks.localDb.transaction).not.toHaveBeenCalled();
  });

  test('returns the latest account-scoped Oil Change', async () => {
    mocks.readQuery.toArray.mockResolvedValue([{
      id: 9, userId: 'account-1', vehicleId: 7,
      date: new Date('2026-03-01'), odometer: 1500, createdAt: new Date(),
    }]);
    await expect(provider.getLastOilChange('7')).resolves.toMatchObject({
      id: '9', vehicleId: '7', userId: 'account-1', odometer: 1500,
    });
  });
});
