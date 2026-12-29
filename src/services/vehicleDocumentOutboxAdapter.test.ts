import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const documents = new Map<string, Record<string, unknown>>();
  const transaction = {
    get: vi.fn(async (reference: { path: string }) => {
      const value = documents.get(reference.path);
      return {
        exists: () => value !== undefined,
        data: () => value,
      };
    }),
    set: vi.fn((reference: { path: string }, value: Record<string, unknown>) => {
      documents.set(reference.path, value);
    }),
    update: vi.fn((reference: { path: string }, value: Record<string, unknown>) => {
      documents.set(reference.path, { ...documents.get(reference.path), ...value });
    }),
    delete: vi.fn((reference: { path: string }) => documents.delete(reference.path)),
  };
  return {
    documents,
    transaction,
    doc: vi.fn((_firestore: unknown, collection: string, id: string) => ({
      path: `${collection}/${id}`,
    })),
    runTransaction: vi.fn(async (_firestore: unknown, callback: (tx: typeof transaction) => unknown) =>
      callback(transaction)),
  };
});

vi.mock('firebase/firestore', () => ({
  doc: mocks.doc,
  runTransaction: mocks.runTransaction,
}));

import {
  deliverVehicleDocumentMutation,
  VehicleDocumentOutboxOperationError,
  type VehicleDocumentOutboxOperation,
} from './vehicleDocumentOutboxAdapter';

const createdAt = new Date('2026-12-27T10:00:00.000Z');
const baseOperation: VehicleDocumentOutboxOperation = {
  operationId: 'document-create-1',
  userId: 'account-1',
  entityType: 'vehicleDocument',
  remoteId: 'document-1',
  operationType: 'create',
  createdAt,
  payload: {
    userId: 'account-1',
    vehicleId: 'vehicle-1',
    type: 'insurance',
    title: 'Insurance policy',
    expiryDate: new Date('2027-12-31T00:00:00.000Z'),
    createdAt,
    updatedAt: createdAt,
    receiptPhotos: [{ id: 'photo-ref', size: 120 }],
  },
};

function seedParent(lifecycle = 'active') {
  mocks.documents.set('vehicles/vehicle-1', {
    userId: 'account-1',
    lifecycle,
  });
}

describe('Vehicle Document outbox adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.documents.clear();
    seedParent();
  });

  test('creates with the persisted ID and immutable operation receipt; exact retry is acknowledged', async () => {
    await expect(deliverVehicleDocumentMutation({} as never, baseOperation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: false,
    });
    expect(mocks.documents.get('vehicleDocuments/document-1')).toEqual(expect.objectContaining({
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      revision: 1,
      createOperationId: 'document-create-1',
      lastMutationOperationId: 'document-create-1',
      lastMutationRevision: 1,
    }));

    await expect(deliverVehicleDocumentMutation({} as never, baseOperation)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: true,
    });
  });

  test('delete validation accepts the minimal vehicleId-only payload', async () => {
    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      title: 'Policy',
      isDeleted: false,
    });
    const deletion: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      operationId: 'document-delete-minimal-payload',
      operationType: 'delete',
      baseRevision: 0,
      payload: { vehicleId: 'vehicle-1' },
    };

    await expect(deliverVehicleDocumentMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: false,
    });
  });

  test('rejects a create payload whose userId differs from the outbox owner', async () => {
    const mismatchedOwner: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      payload: {
        ...baseOperation.payload as Record<string, unknown>,
        userId: 'another-account',
      },
    };

    await expect(deliverVehicleDocumentMutation({} as never, mismatchedOwner)).rejects.toMatchObject({
      kind: 'permanent',
      message: 'Vehicle Document payload owner does not match the outbox account.',
    });
    expect(mocks.documents.has('vehicleDocuments/document-1')).toBe(false);
  });

  test('fails closed when the persisted ID is occupied by another record', async () => {
    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      createOperationId: 'another-operation',
    });
    await expect(deliverVehicleDocumentMutation({} as never, baseOperation)).rejects.toMatchObject({
      kind: 'conflict',
    });
  });

  test('updates mutable fields only and acknowledges the exact operation retry', async () => {
    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      title: 'Old title',
      createdAt,
      createOperationId: 'document-create-1',
      isDeleted: false,
    });
    const update: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      operationId: 'document-update-1',
      operationType: 'update',
      baseRevision: 0,
      payload: {
        ...baseOperation.payload as Record<string, unknown>,
        title: 'Renewed policy',
      },
    };

    await expect(deliverVehicleDocumentMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: false,
    });
    expect(mocks.documents.get('vehicleDocuments/document-1')).toEqual(expect.objectContaining({
      title: 'Renewed policy',
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      createdAt,
      revision: 1,
      lastMutationOperationId: 'document-update-1',
      lastMutationRevision: 1,
    }));

    await expect(deliverVehicleDocumentMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: true,
    });
  });

  test('delete writes a durable tombstone and exact retry does not mutate it again', async () => {
    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      title: 'Policy',
      isDeleted: false,
    });
    const deletion: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      operationId: 'document-delete-1',
      operationType: 'delete',
      baseRevision: 0,
      payload: { vehicleId: 'vehicle-1' },
    };

    await expect(deliverVehicleDocumentMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: false,
    });
    expect(mocks.documents.get('vehicleDocuments/document-1')).toEqual(expect.objectContaining({
      revision: 1,
      isDeleted: true,
      lastMutationOperationId: 'document-delete-1',
      lastMutationRevision: 1,
    }));

    mocks.transaction.update.mockClear();
    await expect(deliverVehicleDocumentMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 1,
      alreadyApplied: true,
    });
    expect(mocks.transaction.update).not.toHaveBeenCalled();
  });

  test('rejects an offline update whose base revision is stale on another device', async () => {
    const remote = {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      title: 'Newer remote title',
      revision: 3,
      createOperationId: 'document-create-1',
      lastMutationOperationId: 'remote-device-update',
      lastMutationRevision: 3,
      isDeleted: false,
    };
    mocks.documents.set('vehicleDocuments/document-1', remote);
    const staleUpdate: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      operationId: 'offline-device-update',
      operationType: 'update',
      baseRevision: 2,
      payload: { ...baseOperation.payload as Record<string, unknown>, title: 'Stale offline title' },
    };

    await expect(deliverVehicleDocumentMutation({} as never, staleUpdate)).rejects.toMatchObject({
      kind: 'conflict',
      message: 'Vehicle Document revision conflict: expected 2, found 3.',
    });
    expect(mocks.documents.get('vehicleDocuments/document-1')).toEqual(remote);
  });

  test('does not race parent deletion and lets the cascade own child cleanup', async () => {
    seedParent('deleting');
    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      title: 'Policy',
      isDeleted: false,
    });
    const deletion: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      operationId: 'document-delete-parent-cascade',
      operationType: 'delete',
      baseRevision: 0,
      payload: { vehicleId: 'vehicle-1' },
    };

    await expect(deliverVehicleDocumentMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      revision: 0,
      alreadyApplied: true,
    });
    expect(mocks.transaction.update).not.toHaveBeenCalled();
    expect(mocks.documents.has('vehicleDocuments/document-1')).toBe(true);
  });

  test('rejects foreign parents, immutable-parent changes, and updates to tombstones', async () => {
    mocks.documents.set('vehicles/vehicle-1', { userId: 'another-account', lifecycle: 'active' });
    await expect(deliverVehicleDocumentMutation({} as never, baseOperation)).rejects.toMatchObject({
      kind: 'conflict',
    });

    seedParent();
    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'another-vehicle',
      isDeleted: false,
    });
    const update: VehicleDocumentOutboxOperation = {
      ...baseOperation,
      operationId: 'document-update-parent-mismatch',
      operationType: 'update',
      baseRevision: 0,
    };
    await expect(deliverVehicleDocumentMutation({} as never, update)).rejects.toMatchObject({
      kind: 'conflict',
    });

    mocks.documents.set('vehicleDocuments/document-1', {
      userId: 'account-1',
      vehicleId: 'vehicle-1',
      isDeleted: true,
    });
    await expect(deliverVehicleDocumentMutation({} as never, {
      ...update,
      operationId: 'document-update-deleted',
    })).rejects.toBeInstanceOf(VehicleDocumentOutboxOperationError);
  });

  test('classifies transient Firestore failures as retryable', async () => {
    mocks.runTransaction.mockRejectedValueOnce(Object.assign(new Error('offline'), {
      code: 'firestore/unavailable',
    }));
    await expect(deliverVehicleDocumentMutation({} as never, baseOperation)).rejects.toMatchObject({
      kind: 'ambiguous',
    });
  });
});
