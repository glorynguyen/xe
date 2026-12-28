import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const get = vi.fn();
  const set = vi.fn();
  const update = vi.fn();
  const transaction = { get, set, update };
  return {
    get, set, update, transaction,
    runTransaction: vi.fn(async (_db: unknown, callback: (tx: unknown) => unknown) => callback(transaction)),
    doc: vi.fn((...args: unknown[]) => args),
  };
});
vi.mock('firebase/firestore', () => ({
  doc: (...args: unknown[]) => mocks.doc(...args),
  runTransaction: (db: unknown, callback: (tx: unknown) => unknown) =>
    mocks.runTransaction(db, callback),
}));

import { deliverOilChangeMutation } from './oilChangeOutboxAdapter';

const now = new Date('2026-01-02T00:00:00.000Z');
const create = {
  operationId: 'oil-create-op',
  userId: 'account-1',
  entityType: 'oilChange' as const,
  localId: '42',
  remoteId: 'legacy_account-1_oilChange_42',
  operationType: 'create' as const,
  createdAt: now,
  baseRevision: 0,
  payload: {
    userId: 'account-1',
    vehicleId: 'vehicle-remote-1',
    date: new Date('2026-01-01T00:00:00.000Z'),
    odometer: 12000,
    notes: 'Oil service',
    createdAt: now,
  },
};
const missing = { exists: () => false };
const parent = (lifecycle = 'active') => ({
  exists: () => true,
  data: () => ({ userId: 'account-1', lifecycle }),
});
const existing = (overrides: Record<string, unknown> = {}) => ({
  exists: () => true,
  data: () => ({
    userId: 'account-1',
    vehicleId: 'vehicle-remote-1',
    date: new Date('2026-01-01T00:00:00.000Z'),
    odometer: 12000,
    revision: 1,
    isDeleted: false,
    createOperationId: 'oil-create-op',
    ...overrides,
  }),
});

describe('deliverOilChangeMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockReset();
    mocks.set.mockReset();
    mocks.update.mockReset();
    mocks.runTransaction.mockImplementation(async (_db, callback) => callback(mocks.transaction));
  });

  test('creates a legacy Oil Change with a revision-1 receipt', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent());
    await expect(deliverOilChangeMutation({} as never, create)).resolves.toEqual({
      revision: 1, alreadyApplied: false,
    });
    expect(mocks.set).toHaveBeenCalledWith(
      [{}, 'oilChanges', create.remoteId],
      expect.objectContaining({
        revision: 1,
        createOperationId: 'oil-create-op',
        lastMutationOperationId: 'oil-create-op',
        isDeleted: false,
      }),
    );
  });

  test('acknowledges a create retry from its stable receipt', async () => {
    mocks.get.mockResolvedValueOnce(existing());
    await expect(deliverOilChangeMutation({} as never, create)).resolves.toEqual({
      revision: 1, alreadyApplied: true,
    });
    expect(mocks.set).not.toHaveBeenCalled();
  });

  test('updates legacy documents without a revision using base revision zero', async () => {
    mocks.get.mockResolvedValueOnce(existing({ revision: undefined, createOperationId: undefined }))
      .mockResolvedValueOnce(parent());
    const operation = {
      ...create,
      operationId: 'oil-update-op',
      operationType: 'update' as const,
      baseRevision: 0,
      payload: { ...create.payload, odometer: 15000 },
    };
    await expect(deliverOilChangeMutation({} as never, operation)).resolves.toEqual({
      revision: 1, alreadyApplied: false,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      [{}, 'oilChanges', create.remoteId],
      expect.objectContaining({
        odometer: 15000,
        revision: 1,
        lastMutationOperationId: 'oil-update-op',
        lastMutationRevision: 1,
      }),
    );
  });

  test('blocks stale revisions instead of overwriting newer legacy history', async () => {
    mocks.get.mockResolvedValueOnce(existing({ revision: 3 })).mockResolvedValueOnce(parent());
    const operation = {
      ...create,
      operationId: 'oil-stale-update',
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, odometer: 2 },
    };
    await expect(deliverOilChangeMutation({} as never, operation)).rejects.toThrow(
      'revision conflict: expected 1, found 3',
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('tombstones a legacy Oil Change and acknowledges retry', async () => {
    mocks.get.mockResolvedValueOnce(existing()).mockResolvedValueOnce(parent());
    const deletion = {
      ...create,
      operationId: 'oil-delete-op',
      operationType: 'delete' as const,
      baseRevision: 1,
      payload: { vehicleId: 'vehicle-remote-1' },
    };
    await expect(deliverOilChangeMutation({} as never, deletion)).resolves.toEqual({
      revision: 2, alreadyApplied: false,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      [{}, 'oilChanges', create.remoteId],
      expect.objectContaining({
        isDeleted: true,
        revision: 2,
        lastMutationOperationId: 'oil-delete-op',
      }),
    );

    mocks.get.mockResolvedValueOnce(existing({
      revision: 2, isDeleted: true,
      lastMutationOperationId: 'oil-delete-op', lastMutationRevision: 2,
    }));
    await expect(deliverOilChangeMutation({} as never, deletion)).resolves.toEqual({
      revision: 2, alreadyApplied: true,
    });
  });

  test('does not create a legacy Oil Change under a deleting Vehicle', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverOilChangeMutation({} as never, create)).rejects.toThrow(
      'Vehicle is deleting',
    );
    expect(mocks.set).not.toHaveBeenCalled();
  });
  test('rejects invalid operation envelopes and malformed legacy payloads before remote access', async () => {
    const invalidOperations = [
      { ...create, entityType: 'part' },
      { ...create, operationType: 'restore' },
      { ...create, operationId: 'bad operation id' },
      { ...create, userId: ' ' },
      { ...create, remoteId: '' },
      { ...create, createdAt: new Date(Number.NaN) },
      { ...create, operationType: 'update', baseRevision: -1 },
      { ...create, payload: [] },
      { ...create, payload: { ...create.payload, vehicleId: '' } },
      { ...create, payload: { ...create.payload, userId: 'another-account' } },
      { ...create, payload: { ...create.payload, date: new Date(Number.NaN) } },
      { ...create, payload: { ...create.payload, createdAt: new Date(Number.NaN) } },
      { ...create, payload: { ...create.payload, odometer: 1.5 } },
      { ...create, payload: { ...create.payload, notes: 5 } },
      { ...create, payload: { ...create.payload, revision: 1 } },
    ];
    for (const operation of invalidOperations) {
      await expect(deliverOilChangeMutation({} as never, operation as never)).rejects.toThrow();
    }
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  test('rejects missing or foreign Vehicle parents and unproven missing mutations', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(missing);
    await expect(deliverOilChangeMutation({} as never, create)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce({
      exists: () => true, data: () => ({ userId: 'another-account', lifecycle: 'active' }),
    });
    await expect(deliverOilChangeMutation({} as never, create)).rejects.toThrow();

    const update = { ...create, operationId: 'oil-update-missing', operationType: 'update' as const, baseRevision: 0 };
    mocks.get.mockResolvedValueOnce(missing);
    await expect(deliverOilChangeMutation({} as never, update)).rejects.toThrow();

    const deletion = { ...create, operationId: 'oil-delete-missing', operationType: 'delete' as const, baseRevision: 0, payload: { vehicleId: 'vehicle-remote-1' } };
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent());
    await expect(deliverOilChangeMutation({} as never, deletion)).rejects.toThrow();
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverOilChangeMutation({} as never, deletion)).resolves.toEqual({ revision: 0, alreadyApplied: true });
  });

  test('rejects owner, Vehicle, revision and deleted-record update conflicts', async () => {
    const update = { ...create, operationId: 'oil-update-op', operationType: 'update' as const, baseRevision: 1 };
    mocks.get.mockResolvedValueOnce(existing({ userId: 'another-account' }));
    await expect(deliverOilChangeMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ vehicleId: 'another-vehicle' }));
    await expect(deliverOilChangeMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ revision: -1 })).mockResolvedValueOnce(parent());
    await expect(deliverOilChangeMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ revision: Number.MAX_SAFE_INTEGER })).mockResolvedValueOnce(parent());
    const overflow = { ...update, baseRevision: Number.MAX_SAFE_INTEGER };
    await expect(deliverOilChangeMutation({} as never, overflow)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ isDeleted: true })).mockResolvedValueOnce(parent());
    await expect(deliverOilChangeMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing()).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverOilChangeMutation({} as never, update)).rejects.toThrow();
  });

  test('acknowledges an already tombstoned record and a child drain reserved by Vehicle deletion', async () => {
    const deletion = { ...create, operationId: 'oil-delete-second', operationType: 'delete' as const, baseRevision: 1, payload: { vehicleId: 'vehicle-remote-1' } };
    mocks.get.mockResolvedValueOnce(existing({ revision: 2, isDeleted: true })).mockResolvedValueOnce(parent());
    await expect(deliverOilChangeMutation({} as never, deletion)).resolves.toEqual({ revision: 2, alreadyApplied: true });

    mocks.get.mockResolvedValueOnce(existing({ revision: 2 })).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverOilChangeMutation({} as never, deletion)).resolves.toEqual({ revision: 2, alreadyApplied: true });
  });
});
