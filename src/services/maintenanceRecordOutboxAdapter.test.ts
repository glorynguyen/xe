import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const documents = new Map<string, Record<string, unknown>>();
  const key = (reference: { collection: string; id: string }) =>
    `${reference.collection}/${reference.id}`;
  const transaction = {
    get: vi.fn(async (reference: { collection: string; id: string }) => {
      const value = documents.get(key(reference));
      return {
        exists: () => value !== undefined,
        data: () => value ?? {},
      };
    }),
    set: vi.fn((reference: { collection: string; id: string }, value: Record<string, unknown>) => {
      documents.set(key(reference), value);
    }),
    update: vi.fn((reference: { collection: string; id: string }, value: Record<string, unknown>) => {
      documents.set(key(reference), { ...(documents.get(key(reference)) ?? {}), ...value });
    }),
  };
  return {
    documents,
    transaction,
    doc: vi.fn((_db: unknown, collection: string, id: string) => ({ collection, id })),
    runTransaction: vi.fn(async (_db: unknown, callback: (tx: typeof transaction) => unknown) =>
      callback(transaction),
    ),
  };
});

vi.mock('firebase/firestore', () => ({
  doc: (db: unknown, collection: string, id: string) => mocks.doc(db, collection, id),
  runTransaction: (db: unknown, callback: (tx: typeof mocks.transaction) => unknown) =>
    mocks.runTransaction(db, callback),
}));

vi.mock('../utils/cleanData', () => ({ cleanData: (value: unknown) => value }));

import {
  deliverMaintenanceRecordMutation,
  MaintenanceRecordOutboxOperationError,
  MaintenanceRecordRevisionConflictError,
} from './maintenanceRecordOutboxAdapter';

const now = new Date('2026-12-27T00:00:00.000Z');
const payload = {
  userId: 'account-1',
  vehicleId: 'vehicle-1',
  reminderTypeId: 'oil-change',
  date: new Date('2026-12-20T00:00:00.000Z'),
  odometer: 52000,
  cost: 120,
  notes: 'Oil service',
  createdAt: new Date('2026-12-20T00:00:00.000Z'),
};

const createOperation = {
  operationId: 'maintenance-create-1',
  userId: 'account-1',
  remoteId: 'record-1',
  entityType: 'maintenanceRecord' as const,
  operationType: 'create' as const,
  payload,
  createdAt: now,
};

describe('Maintenance Record outbox adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.documents.clear();
    mocks.documents.set('vehicles/vehicle-1', {
      userId: 'account-1',
      lifecycle: 'active',
    });
  });

  test('creates revision 1 with durable receipts and acknowledges the same create retry', async () => {
    await expect(deliverMaintenanceRecordMutation({} as never, createOperation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: false,
    });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      { collection: 'maintenanceRecords', id: 'record-1' },
      expect.objectContaining({
        ...payload,
        revision: 1,
        isDeleted: false,
        createOperationId: createOperation.operationId,
        lastMutationOperationId: createOperation.operationId,
        lastMutationRevision: 1,
      }),
    );

    await expect(deliverMaintenanceRecordMutation({} as never, createOperation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: true,
    });
    expect(mocks.transaction.set).toHaveBeenCalledTimes(1);
  });

  test('creates upload intents atomically with a Maintenance Record create and keeps retries idempotent', async () => {
    const operation = {
      ...createOperation,
      payload: { ...payload, receiptPhotos: [{ id: 'photo-1', size: 1200 }] },
    };
    await expect(deliverMaintenanceRecordMutation({} as never, operation)).resolves.toMatchObject({
      revision: 1, alreadyApplied: false,
    });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      { collection: 'receiptPhotoJobs', id: 'maintenance-create-1_photo-1_upload' },
      expect.objectContaining({
        jobId: 'maintenance-create-1_photo-1_upload',
        userId: 'account-1', maintenanceRecordId: 'record-1', photoId: 'photo-1',
        action: 'upload', status: 'pending', attemptCount: 0,
        operationId: 'maintenance-create-1', recordRevision: 1, createdAt: now,
      }),
    );
    await deliverMaintenanceRecordMutation({} as never, operation);
    expect(mocks.transaction.set).toHaveBeenCalledTimes(2);
  });

  test('writes upload/delete intents for the photo diff in the same update transaction', async () => {
    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      receiptPhotos: [{ id: 'keep-photo', size: 10 }, { id: 'remove-photo', size: 20 }],
      revision: 1,
      isDeleted: false,
      createOperationId: createOperation.operationId,
    });
    const update = {
      ...createOperation,
      operationId: 'maintenance-update-photos',
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...payload, receiptPhotos: [{ id: 'keep-photo', size: 10 }, { id: 'add-photo', size: 30 }] },
    };
    await expect(deliverMaintenanceRecordMutation({} as never, update)).resolves.toMatchObject({ revision: 2 });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      { collection: 'receiptPhotoJobs', id: 'maintenance-update-photos_add-photo_upload' },
      expect.objectContaining({ action: 'upload', recordRevision: 2 }),
    );
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      { collection: 'receiptPhotoJobs', id: 'maintenance-update-photos_remove-photo_delete' },
      expect.objectContaining({ action: 'delete', recordRevision: 2 }),
    );
  });

  test('writes delete intents atomically with a Maintenance Record tombstone', async () => {
    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      receiptPhotos: [{ id: 'photo-delete', size: 20 }],
      revision: 1,
      isDeleted: false,
      createOperationId: createOperation.operationId,
    });
    const deletion = {
      ...createOperation,
      operationId: 'maintenance-delete-photos',
      operationType: 'delete' as const,
      baseRevision: 1,
      payload: { vehicleId: 'vehicle-1' },
    };
    await expect(deliverMaintenanceRecordMutation({} as never, deletion)).resolves.toMatchObject({ revision: 2 });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      { collection: 'receiptPhotoJobs', id: 'maintenance-delete-photos_photo-delete_delete' },
      expect.objectContaining({ action: 'delete', recordRevision: 2 }),
    );
  });

  test('does not accept an occupied remote ID without the matching create receipt', async () => {
    mocks.documents.set('maintenanceRecords/record-1', {
      userId: 'account-1',
      revision: 1,
      createOperationId: 'different-operation',
    });
    await expect(deliverMaintenanceRecordMutation({} as never, createOperation))
      .rejects.toMatchObject({ kind: 'conflict' });
  });

  test('updates with an exact base revision and acknowledges an ambiguous retry', async () => {
    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      revision: 1,
      isDeleted: false,
      createOperationId: createOperation.operationId,
    });
    const update = {
      ...createOperation,
      operationId: 'maintenance-update-1',
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...payload, odometer: 53000, notes: 'Updated service' },
    };

    await expect(deliverMaintenanceRecordMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      revision: 2,
      alreadyApplied: false,
    });
    expect(mocks.transaction.update).toHaveBeenCalledWith(
      { collection: 'maintenanceRecords', id: 'record-1' },
      expect.objectContaining({
        odometer: 53000,
        revision: 2,
        updatedAt: now,
        lastMutationOperationId: update.operationId,
        lastMutationRevision: 2,
      }),
    );

    await expect(deliverMaintenanceRecordMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      revision: 2,
      alreadyApplied: true,
    });
    expect(mocks.transaction.update).toHaveBeenCalledTimes(1);
  });

  test('fails closed on stale update revisions and deleted records', async () => {
    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      revision: 3,
      isDeleted: false,
    });
    const update = {
      ...createOperation,
      operationId: 'stale-update',
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...payload, odometer: 54000 },
    };
    await expect(deliverMaintenanceRecordMutation({} as never, update))
      .rejects.toBeInstanceOf(MaintenanceRecordRevisionConflictError);

    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      revision: 3,
      isDeleted: true,
    });
    await expect(deliverMaintenanceRecordMutation({} as never, update))
      .rejects.toMatchObject({ kind: 'conflict' });
  });

  test('soft-deletes with the next revision and acknowledges a repeated delete', async () => {
    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      revision: 2,
      isDeleted: false,
      createOperationId: createOperation.operationId,
    });
    const deletion = {
      ...createOperation,
      operationId: 'maintenance-delete-1',
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId: 'vehicle-1' },
    };

    await expect(deliverMaintenanceRecordMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 3,
      alreadyApplied: false,
    });
    expect(mocks.transaction.update).toHaveBeenCalledWith(
      { collection: 'maintenanceRecords', id: 'record-1' },
      expect.objectContaining({
        isDeleted: true,
        revision: 3,
        lastMutationOperationId: deletion.operationId,
        lastMutationRevision: 3,
      }),
    );

    await expect(deliverMaintenanceRecordMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 3,
      alreadyApplied: true,
    });
    expect(mocks.transaction.update).toHaveBeenCalledTimes(1);
  });

  test('lets a reserved Vehicle deletion own cleanup of a missing child', async () => {
    mocks.documents.set('vehicles/vehicle-1', {
      userId: 'account-1',
      lifecycle: 'deleting',
    });
    const deletion = {
      ...createOperation,
      operationId: 'maintenance-delete-2',
      operationType: 'delete' as const,
      baseRevision: 1,
      payload: { vehicleId: 'vehicle-1' },
    };

    await expect(deliverMaintenanceRecordMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: true,
    });
    expect(mocks.transaction.update).not.toHaveBeenCalled();
    expect(mocks.transaction.set).not.toHaveBeenCalled();
  });

  test('validates account ownership, parent identity, and revision metadata', async () => {
    await expect(deliverMaintenanceRecordMutation({} as never, {
      ...createOperation,
      payload: { ...payload, userId: 'other-account' },
    })).rejects.toBeInstanceOf(MaintenanceRecordOutboxOperationError);

    mocks.documents.set('maintenanceRecords/record-1', {
      ...payload,
      userId: 'account-1',
      vehicleId: 'another-vehicle',
      revision: 1,
      isDeleted: false,
    });
    const update = {
      ...createOperation,
      operationId: 'wrong-parent-update',
      operationType: 'update' as const,
      baseRevision: 1,
      payload,
    };
    await expect(deliverMaintenanceRecordMutation({} as never, update))
      .rejects.toMatchObject({ kind: 'conflict' });
  });

  test('requires a custom reminder type to belong to the same account and Vehicle', async () => {
    mocks.documents.set('reminderTypes/custom-1', {
      userId: 'another-account',
      isCustom: true,
      vehicleId: 'vehicle-1',
    });
    await expect(deliverMaintenanceRecordMutation({} as never, {
      ...createOperation,
      payload: { ...payload, reminderTypeId: 'custom-1' },
    })).rejects.toMatchObject({ kind: 'conflict' });
  });

  test('rejects payloads that try to set server-managed revision fields', async () => {
    await expect(deliverMaintenanceRecordMutation({} as never, {
      ...createOperation,
      payload: { ...payload, revision: 99 },
    })).rejects.toBeInstanceOf(MaintenanceRecordOutboxOperationError);
  });
});
