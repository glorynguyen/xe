import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const partsTable = {
    get: vi.fn(),
    add: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const vehiclesTable = { get: vi.fn() };
  const syncIdentityMapTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  const syncOutboxTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  let identityKey: unknown[] = [];

  const identityQuery = {
    equals: vi.fn((key: unknown[]) => { identityKey = key; return identityQuery; }),
    first: vi.fn(async () => identityKey[1] === 'vehicle'
      ? { remoteId: 'remote-vehicle-7' }
      : { remoteId: 'remote-part-1', remoteRevision: 1 }),
  };
  let outboxPredicate: ((entry: Record<string, unknown>) => boolean) | undefined;
  const outboxQuery = {
    between: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    filter: vi.fn((predicate: (entry: Record<string, unknown>) => boolean) => {
      outboxPredicate = predicate;
      return outboxQuery;
    }),
    toArray: vi.fn(async () => [
      { operationId: 'vehicle-create', entityType: 'vehicle', localId: '7', operationType: 'create', status: 'pending' },
      { operationId: 'part-create', entityType: 'part', localId: 'part-local-1', operationType: 'create', status: 'pending' },
    ].filter((entry) => !outboxPredicate || outboxPredicate(entry))),
  };
  syncIdentityMapTable.where.mockReturnValue(identityQuery);
  syncOutboxTable.where.mockReturnValue(outboxQuery);
  const localDb = {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => unknown) => callback()),
  };
  return {
    partsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable,
    identityQuery, outboxQuery, localDb,
  };
});

vi.mock('../localDb', () => ({
  default: mocks.localDb,
  partsTable: mocks.partsTable,
  vehiclesTable: mocks.vehiclesTable,
  syncIdentityMapTable: mocks.syncIdentityMapTable,
  syncOutboxTable: mocks.syncOutboxTable,
}));

import { IndexedDBPartProvider } from './IndexedDBPartProvider';

describe('IndexedDBPartProvider revisioned outbox writes', () => {
  let provider: IndexedDBPartProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    let id = 0;
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => `generated-${++id}`) });
    provider = new IndexedDBPartProvider('account-1');
    mocks.vehiclesTable.get.mockResolvedValue({
      id: 7, userId: 'account-1', lifecycle: 'active',
    });
    mocks.partsTable.get.mockResolvedValue({
      id: 'part-local-1',
      userId: 'account-1',
      vehicleId: '7',
      name: 'Air filter',
      quantity: 4,
      minQuantity: 1,
      syncRevision: 1,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  test('creates a Part, identity and revision-1 outbox intent atomically', async () => {
    const id = await provider.addPart({
      vehicleId: '7',
      name: 'Air filter',
      quantity: 4,
      minQuantity: 1,
      cost: 20,
    });

    expect(id).toBe('generated-1');
    expect(mocks.localDb.transaction).toHaveBeenCalledWith(
      'rw',
      expect.arrayContaining([
        mocks.partsTable, mocks.vehiclesTable,
        mocks.syncIdentityMapTable, mocks.syncOutboxTable,
      ]),
      expect.any(Function),
    );
    expect(mocks.partsTable.add).toHaveBeenCalledWith(expect.objectContaining({
      id,
      userId: 'account-1',
      syncRevision: 1,
    }));
    expect(mocks.syncIdentityMapTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'part', localId: id, remoteId: id, remoteRevision: 1,
    }));
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'part',
      operationType: 'create',
      baseRevision: 0,
      payload: expect.objectContaining({
        userId: 'account-1',
        vehicleId: 'remote-vehicle-7',
        quantity: 4,
      }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
  });

  test('queues absolute quantity targets with base revisions and dependencies', async () => {
    await provider.adjustPartQuantity('part-local-1', 2);

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'part',
      operationType: 'update',
      baseRevision: 1,
      payload: expect.objectContaining({ quantity: 6 }),
      dependsOnOperationIds: expect.arrayContaining(['vehicle-create', 'part-create']),
    }));
    expect(mocks.partsTable.put).toHaveBeenCalledWith(expect.objectContaining({
      id: 'part-local-1',
      quantity: 6,
      syncRevision: 2,
    }));
  });

  test('queues an idempotent delete after prior Part and Vehicle operations', async () => {
    await provider.deletePart('part-local-1');

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'part',
      operationType: 'delete',
      baseRevision: 1,
      remoteId: 'remote-part-1',
      payload: { vehicleId: 'remote-vehicle-7' },
      dependsOnOperationIds: expect.arrayContaining(['vehicle-create', 'part-create']),
    }));
    expect(mocks.partsTable.delete).toHaveBeenCalledWith('part-local-1');
  });

  test('rejects reparenting and invalid quantities', async () => {
    await expect(provider.updatePart('part-local-1', { vehicleId: '8' }))
      .rejects.toThrow('cannot be moved');
    await expect(provider.updatePart('part-local-1', { quantity: -1 }))
      .rejects.toThrow('non-negative finite');
    expect(mocks.syncOutboxTable.add).not.toHaveBeenCalled();
  });

  test('allows user-wide Parts without a Vehicle dependency', async () => {
    const localProvider = new IndexedDBPartProvider('local');
    await localProvider.addPart({ name: 'Universal fuse', quantity: 2 });
    expect(mocks.partsTable.add).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'local',
      name: 'Universal fuse',
    }));
    expect(mocks.localDb.transaction).not.toHaveBeenCalled();
  });
});
