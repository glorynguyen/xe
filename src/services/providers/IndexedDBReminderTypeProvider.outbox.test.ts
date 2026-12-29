import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const reminderTypesTable = {
    toArray: vi.fn().mockResolvedValue([]), get: vi.fn(), add: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined), delete: vi.fn().mockResolvedValue(undefined),
  };
  const vehiclesTable = { get: vi.fn() };
  let identityKey: unknown[] = [];
  const identityQuery = {
    equals: vi.fn((key: unknown[]) => { identityKey = key; return identityQuery; }),
    first: vi.fn(async () => identityKey[1] === 'vehicle'
      ? { remoteId: 'remote-vehicle-7' }
      : undefined),
  };
  const syncIdentityMapTable = { where: vi.fn(() => identityQuery), add: vi.fn().mockResolvedValue(undefined) };
  const outboxQuery = {
    between: vi.fn(),
    equals: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    toArray: vi.fn(),
  };
  outboxQuery.between.mockReturnValue(outboxQuery);
  const syncOutboxTable = { where: vi.fn(() => outboxQuery), add: vi.fn().mockResolvedValue(undefined) };
  const localDb = {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => unknown) => callback()),
  };
  return {
    reminderTypesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable,
    identityQuery, outboxQuery, localDb,
  };
});

vi.mock('dexie', () => ({ liveQuery: vi.fn() }));
vi.mock('../localDb', () => ({
  default: mocks.localDb,
  reminderTypesTable: mocks.reminderTypesTable,
  vehiclesTable: mocks.vehiclesTable,
  syncIdentityMapTable: mocks.syncIdentityMapTable,
  syncOutboxTable: mocks.syncOutboxTable,
}));

import { IndexedDBReminderTypeProvider } from './IndexedDBReminderTypeProvider';

describe('IndexedDBReminderTypeProvider authenticated outbox writes', () => {
  let provider: IndexedDBReminderTypeProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: vi.fn()
      .mockReturnValueOnce('reminder-type-remote-id')
      .mockReturnValueOnce('create-operation')
      .mockReturnValueOnce('update-operation')
      .mockReturnValueOnce('delete-operation') });
    provider = new IndexedDBReminderTypeProvider('account-1');
    mocks.vehiclesTable.get.mockResolvedValue({ id: 7, userId: 'account-1' });
    mocks.reminderTypesTable.get.mockResolvedValue(null);
    mocks.outboxQuery.toArray.mockResolvedValue([
      { operationId: 'vehicle-create', operationType: 'create', status: 'pending' },
      { operationId: 'old-ack', operationType: 'update', status: 'acknowledged' },
    ]);
  });

  test('creates a custom reminder type with remote identity and parent dependency', async () => {
    const id = await provider.create({
      name: 'Air Filter', icon: 'filter', isCustom: true, vehicleId: 7,
      defaultIntervalKm: 10000, defaultIntervalDays: 365,
    } as any);

    expect(id).toBe('air-filter');
    expect(mocks.reminderTypesTable.add).toHaveBeenCalledWith(expect.objectContaining({
      id: 'air-filter', userId: 'account-1', isCustom: true,
    }));
    expect(mocks.syncIdentityMapTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'reminderType', localId: 'air-filter', remoteId: 'reminder-type-remote-id',
    }));
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'reminderType', operationType: 'create',
      payload: expect.objectContaining({
        name: 'Air Filter', vehicleId: 'remote-vehicle-7',
        defaultIntervalKm: 10000, defaultIntervalDays: 365,
      }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
  });

  test('updates a custom reminder type and combines type and Vehicle dependencies', async () => {
    mocks.reminderTypesTable.get.mockResolvedValue({
      id: 'air-filter', userId: 'account-1', isCustom: true, name: 'Air Filter',
      icon: 'filter', vehicleId: 7, defaultIntervalKm: 10000, defaultIntervalDays: 365,
    });
    mocks.identityQuery.first.mockImplementation(async () => {
      const key = (mocks.identityQuery.equals.mock.calls.at(-1)?.[0] ?? []) as unknown[];
      return key[1] === 'vehicle'
        ? { remoteId: 'remote-vehicle-7' }
        : { remoteId: 'remote-reminder-type' };
    });
    await provider.update('air-filter', { name: 'Updated filter', defaultIntervalKm: 12000 });

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'reminderType', operationType: 'update',
      remoteId: 'remote-reminder-type',
      payload: expect.objectContaining({ name: 'Updated filter', vehicleId: 'remote-vehicle-7' }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
    expect(mocks.reminderTypesTable.update).toHaveBeenCalledWith(
      'air-filter', { name: 'Updated filter', defaultIntervalKm: 12000 },
    );
  });

  test('deletes a custom reminder type and queues its delete operation', async () => {
    mocks.reminderTypesTable.get.mockResolvedValue({
      id: 'air-filter', userId: 'account-1', isCustom: true, name: 'Air Filter',
      icon: 'filter', vehicleId: 7, defaultIntervalKm: 10000, defaultIntervalDays: 365,
    });
    mocks.identityQuery.first.mockImplementation(async () => {
      const key = (mocks.identityQuery.equals.mock.calls.at(-1)?.[0] ?? []) as unknown[];
      return key[1] === 'vehicle'
        ? { remoteId: 'remote-vehicle-7' }
        : { remoteId: 'remote-reminder-type' };
    });
    await provider.delete('air-filter');

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'reminderType', operationType: 'delete',
      remoteId: 'remote-reminder-type',
      payload: { vehicleId: 'remote-vehicle-7' },
      dependsOnOperationIds: ['vehicle-create'],
    }));
    expect(mocks.reminderTypesTable.delete).toHaveBeenCalledWith('air-filter');
  });

  test('rejects invalid, foreign-owned, and pending-delete Vehicle dependencies', async () => {
    mocks.reminderTypesTable.get.mockResolvedValue(null);
    mocks.identityQuery.first.mockImplementation(async () => {
      const key = (mocks.identityQuery.equals.mock.calls.at(-1)?.[0] ?? []) as unknown[];
      return key[1] === 'vehicle' ? { remoteId: 'remote-vehicle-7' } : undefined;
    });
    await expect(provider.create({
      name: 'No parent', isCustom: true, vehicleId: 'invalid',
    } as any)).rejects.toThrow('Invalid local Vehicle ID');

    mocks.vehiclesTable.get.mockResolvedValueOnce({ id: 7, userId: 'another-account' });
    await expect(provider.create({
      name: 'Foreign parent', isCustom: true, vehicleId: 7,
    } as any)).rejects.toThrow('owned by this account');

    mocks.vehiclesTable.get.mockResolvedValueOnce({ id: 7, userId: 'account-1' });
    mocks.identityQuery.first.mockResolvedValueOnce({ remoteId: 'remote-vehicle-7' });
    mocks.outboxQuery.toArray.mockResolvedValueOnce([
      { operationId: 'vehicle-delete', operationType: 'delete', status: 'pending' },
    ]);
    await expect(provider.create({
      name: 'Deleting parent', isCustom: true, vehicleId: 7,
    } as any)).rejects.toThrow('pending deletion');
  });
});
