import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const maintenanceRecordsTable = {
    get: vi.fn(), add: vi.fn().mockResolvedValue(21), update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined), toCollection: vi.fn(), where: vi.fn(),
  };
  const vehiclesTable = { get: vi.fn() };
  const reminderTypesTable = { get: vi.fn() };
  const identityQuery = { equals: vi.fn(), first: vi.fn() };
  let identityKey: unknown[] = [];
  identityQuery.equals.mockImplementation((key: unknown[]) => { identityKey = key; return identityQuery; });
  identityQuery.first.mockImplementation(async () => {
    if (identityKey[1] === 'vehicle') return { remoteId: 'remote-vehicle-7' };
    if (identityKey[1] === 'maintenanceRecord') return { remoteId: 'remote-record-21' };
    return undefined;
  });
  const syncIdentityMapTable = { where: vi.fn(() => identityQuery), add: vi.fn().mockResolvedValue(undefined) };
  const outboxQuery = {
    between: vi.fn(),
    equals: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    toArray: vi.fn(),
  };
  outboxQuery.between.mockReturnValue(outboxQuery);
  const syncOutboxTable = { where: vi.fn(() => outboxQuery), add: vi.fn().mockResolvedValue(undefined) };
  const receiptPhotoJobsTable = {};
  const localDb = {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => unknown) => callback()),
  };
  return {
    maintenanceRecordsTable, vehiclesTable, reminderTypesTable,
    syncIdentityMapTable, syncOutboxTable, receiptPhotoJobsTable, identityQuery, outboxQuery, localDb,
  };
});

vi.mock('dexie', () => ({ liveQuery: vi.fn() }));
vi.mock('../localDb', () => ({
  default: mocks.localDb,
  maintenanceRecordsTable: mocks.maintenanceRecordsTable,
  vehiclesTable: mocks.vehiclesTable,
  reminderTypesTable: mocks.reminderTypesTable,
  syncIdentityMapTable: mocks.syncIdentityMapTable,
  syncOutboxTable: mocks.syncOutboxTable,
  receiptPhotoJobsTable: mocks.receiptPhotoJobsTable,
}));
vi.mock('../receiptPhotoJobs', () => ({
  createReceiptPhotoJobId: (operationId: string, photoId: string, action: string) => `${operationId}_${photoId}_${action}`,
  enqueueReceiptPhotoJobInTransaction: vi.fn(async () => 'photo-job-id'),
}));

import { IndexedDBMaintenanceRecordProvider } from './IndexedDBMaintenanceRecordProvider';

describe('IndexedDBMaintenanceRecordProvider authenticated outbox writes', () => {
  let provider: IndexedDBMaintenanceRecordProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: vi.fn()
      .mockReturnValueOnce('create-operation')
      .mockReturnValueOnce('maintenance-record-remote-id')
      .mockReturnValueOnce('update-operation')
      .mockReturnValueOnce('delete-operation') });
    provider = new IndexedDBMaintenanceRecordProvider('account-1');
    mocks.vehiclesTable.get.mockResolvedValue({ id: 7, userId: 'account-1' });
    mocks.maintenanceRecordsTable.get.mockResolvedValue({
      id: 21, userId: 'account-1', vehicleId: 7, reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), odometer: 50000, createdAt: new Date('2026-01-01'),
    });
    mocks.outboxQuery.toArray.mockResolvedValue([
      { operationId: 'vehicle-create', operationType: 'create', status: 'pending' },
      { operationId: 'old-ack', operationType: 'update', status: 'acknowledged' },
    ]);
  });

  const record = {
    vehicleId: '7', reminderTypeId: 'oil-change', date: new Date('2026-01-01'),
    odometer: 50000, cost: 100, currency: 'USD',
    serviceProviderName: 'Workshop', serviceProviderPhone: '123',
    serviceProviderAddress: 'Street', warrantyUntilDate: new Date('2027-01-01'),
    warrantyUntilOdometer: 60000, notes: 'service',
    receiptPhotos: [{ id: 'photo-1', size: 100 }],
  };

  test('creates a record with stable identity and a dependent create operation', async () => {
    await provider.addMaintenanceRecord(record as any);

    expect(mocks.maintenanceRecordsTable.add).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'account-1', vehicleId: 7, reminderTypeId: 'oil-change', syncRevision: 1,
    }));
    expect(mocks.syncIdentityMapTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'maintenanceRecord', localId: '21', remoteId: 'maintenance-record-remote-id',
    }));
    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'maintenanceRecord', operationType: 'create',
      payload: expect.objectContaining({
        vehicleId: 'remote-vehicle-7', reminderTypeId: 'oil-change',
        serviceProviderName: 'Workshop', receiptPhotos: [{ id: 'photo-1', size: 100 }],
      }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
    const { enqueueReceiptPhotoJobInTransaction } = await import('../receiptPhotoJobs');
    expect(enqueueReceiptPhotoJobInTransaction).toHaveBeenCalledWith(
      'account-1', 'photo-1', 'upload', expect.any(Date), 'create-operation_photo-1_upload',
    );
  });

  test('updates a record and queues dependencies on prior and parent operations', async () => {
    await provider.updateMaintenanceRecord('21', { odometer: 52000, notes: 'updated' });

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'maintenanceRecord', operationType: 'update', baseRevision: 0,
      remoteId: 'remote-record-21',
      payload: expect.objectContaining({ odometer: 52000, vehicleId: 'remote-vehicle-7' }),
      dependsOnOperationIds: ['vehicle-create'],
    }));
    expect(mocks.maintenanceRecordsTable.update).toHaveBeenCalledWith(
      21, expect.objectContaining({ odometer: 52000, notes: 'updated', syncRevision: 1 }),
    );
  });

  test('deletes a record and queues a delete operation before removing it locally', async () => {
    await provider.deleteMaintenanceRecord('21');

    expect(mocks.syncOutboxTable.add).toHaveBeenCalledWith(expect.objectContaining({
      entityType: 'maintenanceRecord', operationType: 'delete', baseRevision: 0,
      remoteId: 'remote-record-21',
      payload: { vehicleId: 'remote-vehicle-7' },
      dependsOnOperationIds: ['vehicle-create'],
    }));
    expect(mocks.maintenanceRecordsTable.delete).toHaveBeenCalledWith(21);
  });

  test('queues upload and delete intents for the photo diff in the same record update', async () => {
    mocks.maintenanceRecordsTable.get.mockResolvedValueOnce({
      id: 21, userId: 'account-1', vehicleId: 7, reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), odometer: 50000, createdAt: new Date('2026-01-01'),
      receiptPhotos: [{ id: 'keep-photo', size: 10 }, { id: 'removed-photo', size: 20 }],
    });
    await provider.updateMaintenanceRecord('21', {
      receiptPhotos: [{ id: 'keep-photo', size: 10 }, { id: 'added-photo', size: 30 }],
    });
    const { enqueueReceiptPhotoJobInTransaction } = await import('../receiptPhotoJobs');
    expect(enqueueReceiptPhotoJobInTransaction).toHaveBeenCalledWith(
      'account-1', 'added-photo', 'upload', expect.any(Date), expect.stringMatching(/^.+_added-photo_upload$/),
    );
    expect(enqueueReceiptPhotoJobInTransaction).toHaveBeenCalledWith(
      'account-1', 'removed-photo', 'delete', expect.any(Date), expect.stringMatching(/^.+_removed-photo_delete$/),
    );
    expect(enqueueReceiptPhotoJobInTransaction).not.toHaveBeenCalledWith(
      'account-1', 'keep-photo', expect.anything(), expect.anything(),
    );
  });

  test('queues cloud deletes for attached photos when a record is deleted', async () => {
    mocks.maintenanceRecordsTable.get.mockResolvedValueOnce({
      id: 21, userId: 'account-1', vehicleId: 7, reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), odometer: 50000, createdAt: new Date('2026-01-01'),
      receiptPhotos: [{ id: 'photo-to-delete', size: 40 }],
    });
    await provider.deleteMaintenanceRecord('21');
    const { enqueueReceiptPhotoJobInTransaction } = await import('../receiptPhotoJobs');
    expect(enqueueReceiptPhotoJobInTransaction).toHaveBeenCalledWith(
      'account-1', 'photo-to-delete', 'delete', expect.any(Date), expect.stringMatching(/^.+_photo-to-delete_delete$/),
    );
  });

  test('rejects cross-account parents and Vehicles pending deletion', async () => {
    mocks.vehiclesTable.get.mockResolvedValueOnce({ id: 7, userId: 'another-account' });
    await expect(provider.addMaintenanceRecord(record as any)).rejects.toThrow('owned by this account');

    mocks.vehiclesTable.get.mockResolvedValueOnce({ id: 7, userId: 'account-1' });
    mocks.outboxQuery.toArray.mockResolvedValueOnce([
      { operationId: 'vehicle-delete', operationType: 'delete', status: 'pending' },
    ]);
    await expect(provider.addMaintenanceRecord(record as any)).rejects.toThrow('pending deletion');
  });
});
