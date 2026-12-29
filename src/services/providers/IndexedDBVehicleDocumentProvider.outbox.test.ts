import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const vehicleDocumentsTable = {
    get: vi.fn(),
    add: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    toArray: vi.fn().mockResolvedValue([]),
    where: vi.fn(),
    equals: vi.fn(),
  };
  const vehiclesTable = { get: vi.fn() };
  const syncIdentityMapTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  const syncOutboxTable = { where: vi.fn(), add: vi.fn().mockResolvedValue(undefined) };
  let identityKey: unknown[] = [];
  const identityQuery = {
    equals: vi.fn((key: unknown[]) => { identityKey = key; return identityQuery; }),
    first: vi.fn(async (): Promise<{ remoteId: string } | undefined> => identityKey[1] === 'vehicle'
      ? { remoteId: 'remote-vehicle-7' }
      : { remoteId: 'remote-document-1' }),
  };
  const outboxQuery = {
    between: vi.fn(),
    equals: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    toArray: vi.fn(),
  };
  syncIdentityMapTable.where.mockReturnValue(identityQuery);
  syncOutboxTable.where.mockReturnValue(outboxQuery);
  outboxQuery.between.mockReturnValue(outboxQuery);
  const localDb = {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => unknown) => callback()),
  };
  return {
    vehicleDocumentsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable,
    identityQuery, outboxQuery, localDb,
  };
});

vi.mock('dexie', () => ({ liveQuery: vi.fn() }));
vi.mock('../localDb', () => ({
  default: mocks.localDb,
  vehicleDocumentsTable: mocks.vehicleDocumentsTable,
  vehiclesTable: mocks.vehiclesTable,
  syncIdentityMapTable: mocks.syncIdentityMapTable,
  syncOutboxTable: mocks.syncOutboxTable,
}));

import { IndexedDBVehicleDocumentProvider } from './IndexedDBVehicleDocumentProvider';

describe('IndexedDBVehicleDocumentProvider authenticated outbox writes', () => {
  let provider: IndexedDBVehicleDocumentProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: vi.fn()
      .mockReturnValueOnce('document-id')
      .mockReturnValueOnce('create-operation')
      .mockReturnValueOnce('update-operation')
      .mockReturnValueOnce('delete-operation') });
    provider = new IndexedDBVehicleDocumentProvider('account-1');
    mocks.vehiclesTable.get.mockResolvedValue({ id: 7, userId: 'account-1' });
    mocks.identityQuery.first.mockImplementation(async () => {
      const key = (mocks.identityQuery.equals.mock.calls.at(-1)?.[0] ?? []) as unknown[];
      return key[1] === 'vehicle'
        ? { remoteId: 'remote-vehicle-7' }
        : { remoteId: 'remote-document-1', remoteRevision: 4 };
    });
    mocks.outboxQuery.toArray.mockResolvedValue([
      { operationId: 'vehicle-create', operationType: 'create', status: 'pending' },
      { operationId: 'old-ack', operationType: 'update', status: 'acknowledged' },
    ]);
    mocks.vehicleDocumentsTable.get.mockResolvedValue({
      id: 'document-id', vehicleId: '7', userId: 'account-1', type: 'insurance',
      title: 'Policy', expiryDate: new Date('2027-01-01'),
      createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'),
    });
  });

  test('creates a local document, identity, and outbox operation atomically', async () => {
    await provider.addVehicleDocument({
      vehicleId: '7', type: 'insurance', title: 'Policy',
      provider: 'Insurer', policyNumber: 'P-1',
      issueDate: new Date('2026-01-01'), expiryDate: new Date('2027-01-01'),
      cost: 100, currency: 'USD', notes: 'renewal',
      receiptPhotos: ['photo-1'],
    } as any);

    expect(mocks.localDb.transaction).toHaveBeenCalledWith(
      'rw',
      expect.arrayContaining([mocks.vehicleDocumentsTable, mocks.vehiclesTable, mocks.syncIdentityMapTable, mocks.syncOutboxTable]),
      expect.any(Function),
    );
    expect(mocks.vehicleDocumentsTable.add).toHaveBeenCalledWith(expect.objectContaining({
      id: 'document-id', userId: 'account-1', vehicleId: '7',
    }));
    expect(mocks.syncIdentityMapTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'vehicleDocument', localId: 'document-id', remoteId: 'document-id',
    }));
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'vehicleDocument', operationType: 'create',
      payload: expect.objectContaining({ vehicleId: 'remote-vehicle-7', policyNumber: 'P-1' }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
  });

  test('updates the local document and queues an update with prior dependencies', async () => {
    mocks.outboxQuery.toArray.mockResolvedValue([
      { operationId: 'prior-pending', status: 'pending' },
      { operationId: 'prior-ack', status: 'acknowledged' },
    ]);

    await provider.updateVehicleDocument('document-id', {
      title: 'Updated policy', notes: 'updated',
    });

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'vehicleDocument', operationType: 'update',
      remoteId: 'remote-document-1',
      baseRevision: 5,
      dependsOnOperationIds: ['prior-pending'],
      payload: expect.objectContaining({ title: 'Updated policy', vehicleId: 'remote-vehicle-7' }),
    }));
    expect(mocks.vehicleDocumentsTable.update).toHaveBeenCalledWith(
      'document-id',
      expect.objectContaining({ title: 'Updated policy', updatedAt: expect.any(Date) }),
    );
  });

  test('deletes the local document and queues a delete operation', async () => {
    mocks.outboxQuery.toArray.mockResolvedValue([
      { operationId: 'prior-pending', status: 'pending' },
    ]);

    await provider.deleteVehicleDocument('document-id');

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'vehicleDocument', operationType: 'delete',
      remoteId: 'remote-document-1',
      baseRevision: 5,
      payload: { vehicleId: 'remote-vehicle-7' },
      dependsOnOperationIds: ['prior-pending'],
    }));
    expect(mocks.vehicleDocumentsTable.delete).toHaveBeenCalledWith('document-id');
  });

  test('rejects writes when the parent Vehicle is missing or owned by another account', async () => {
    mocks.vehiclesTable.get.mockResolvedValueOnce(undefined);
    await expect(provider.addVehicleDocument({
      vehicleId: '7', type: 'insurance', title: 'Policy', expiryDate: new Date(),
    } as any)).rejects.toThrow('owned by this account');

    mocks.vehiclesTable.get.mockResolvedValueOnce({ id: 7, userId: 'another-account' });
    await expect(provider.addVehicleDocument({
      vehicleId: '7', type: 'insurance', title: 'Policy', expiryDate: new Date(),
    } as any)).rejects.toThrow('owned by this account');
  });

  test('rejects invalid parent IDs and Vehicles without a remote identity', async () => {
    await expect(provider.addVehicleDocument({
      vehicleId: '0', type: 'insurance', title: 'Policy', expiryDate: new Date(),
    } as any)).rejects.toThrow('Invalid Vehicle document parent ID');

    mocks.identityQuery.first.mockResolvedValueOnce(undefined);
    await expect(provider.addVehicleDocument({
      vehicleId: '7', type: 'insurance', title: 'Policy', expiryDate: new Date(),
    } as any)).rejects.toThrow('no remote identity');
  });

  test('rejects writes while the parent Vehicle has a pending delete', async () => {
    mocks.outboxQuery.toArray.mockResolvedValueOnce([
      { operationId: 'delete-vehicle', operationType: 'delete', status: 'pending' },
    ]);

    await expect(provider.addVehicleDocument({
      vehicleId: '7', type: 'insurance', title: 'Policy', expiryDate: new Date(),
    } as any)).rejects.toThrow('pending deletion');
  });
});
