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

import { deliverPartMutation } from './partOutboxAdapter';

const now = new Date('2026-01-02T00:00:00.000Z');
const create = {
  operationId: 'part-create-op',
  userId: 'account-1',
  entityType: 'part' as const,
  localId: 'part-local-1',
  remoteId: 'part-remote-1',
  operationType: 'create' as const,
  createdAt: now,
  baseRevision: 0,
  payload: {
    userId: 'account-1',
    vehicleId: 'vehicle-remote-1',
    name: 'Air filter',
    quantity: 4,
    minQuantity: 1,
    cost: 20,
    createdAt: now,
    updatedAt: now,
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
    name: 'Air filter',
    quantity: 4,
    revision: 1,
    isDeleted: false,
    createOperationId: 'part-create-op',
    ...overrides,
  }),
});

describe('deliverPartMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockReset();
    mocks.set.mockReset();
    mocks.update.mockReset();
    mocks.runTransaction.mockImplementation(async (_db, callback) => callback(mocks.transaction));
  });

  test('creates revision 1 with a stable create receipt', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent());

    await expect(deliverPartMutation({} as never, create)).resolves.toEqual({
      revision: 1,
      alreadyApplied: false,
    });
    expect(mocks.set).toHaveBeenCalledWith(
      [{}, 'parts', 'part-remote-1'],
      expect.objectContaining({
        userId: 'account-1',
        quantity: 4,
        revision: 1,
        createOperationId: 'part-create-op',
        lastMutationOperationId: 'part-create-op',
        lastMutationRevision: 1,
        isDeleted: false,
      }),
    );
  });

  test('acknowledges a create retry with the original receipt', async () => {
    mocks.get.mockResolvedValueOnce(existing({ createOperationId: 'part-create-op' }));
    await expect(deliverPartMutation({} as never, create)).resolves.toEqual({
      revision: 1,
      alreadyApplied: true,
    });
    expect(mocks.set).not.toHaveBeenCalled();
  });

  test('updates an absolute quantity target only when base revision matches', async () => {
    mocks.get.mockResolvedValueOnce(existing()).mockResolvedValueOnce(parent());
    const operation = {
      ...create,
      operationId: 'part-update-op',
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, quantity: 6, updatedAt: new Date('2026-01-03T00:00:00.000Z') },
    };

    await expect(deliverPartMutation({} as never, operation)).resolves.toEqual({
      revision: 2,
      alreadyApplied: false,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      [{}, 'parts', 'part-remote-1'],
      expect.objectContaining({
        quantity: 6,
        revision: 2,
        lastMutationOperationId: 'part-update-op',
        lastMutationRevision: 2,
      }),
    );
  });

  test('blocks stale base revisions instead of overwriting concurrent quantity changes', async () => {
    mocks.get.mockResolvedValueOnce(existing({ revision: 3 })).mockResolvedValueOnce(parent());
    const operation = {
      ...create,
      operationId: 'stale-part-update',
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, quantity: 2 },
    };

    await expect(deliverPartMutation({} as never, operation)).rejects.toThrow(
      'Part revision conflict: expected 1, found 3',
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('tombstones a Part with the next revision', async () => {
    mocks.get.mockResolvedValueOnce(existing()).mockResolvedValueOnce(parent());
    const operation = {
      ...create,
      operationId: 'part-delete-op',
      operationType: 'delete' as const,
      baseRevision: 1,
      payload: { vehicleId: 'vehicle-remote-1' },
    };

    await expect(deliverPartMutation({} as never, operation)).resolves.toEqual({
      revision: 2,
      alreadyApplied: false,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      [{}, 'parts', 'part-remote-1'],
      expect.objectContaining({
        isDeleted: true,
        revision: 2,
        lastMutationOperationId: 'part-delete-op',
        lastMutationRevision: 2,
      }),
    );
  });

  test('supports account-wide Parts without a Vehicle parent', async () => {
    mocks.get.mockResolvedValueOnce(missing);
    const operation = {
      ...create,
      remoteId: 'account-wide-part',
      payload: { ...create.payload, vehicleId: undefined },
    };
    delete (operation.payload as Record<string, unknown>).vehicleId;

    await expect(deliverPartMutation({} as never, operation)).resolves.toEqual({
      revision: 1,
      alreadyApplied: false,
    });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.set).toHaveBeenCalled();
  });

  test('rejects create under a deleting Vehicle', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverPartMutation({} as never, create)).rejects.toThrow(
      'Cannot create a Part while its Vehicle is deleting',
    );
    expect(mocks.set).not.toHaveBeenCalled();
  });
  test('rejects invalid operation envelopes and Part payload fields before remote access', async () => {
    const invalidOperations = [
      { ...create, entityType: 'fuelRecord' },
      { ...create, operationType: 'restore' },
      { ...create, operationId: '' },
      { ...create, userId: ' ' },
      { ...create, remoteId: '' },
      { ...create, createdAt: new Date(Number.NaN) },
      { ...create, operationType: 'update', baseRevision: -1 },
      { ...create, payload: [] },
      { ...create, payload: { ...create.payload, vehicleId: '' } },
      { ...create, payload: { ...create.payload, userId: 'another-account' } },
      { ...create, payload: { ...create.payload, name: ' ' } },
      { ...create, payload: { ...create.payload, name: 'x'.repeat(257) } },
      { ...create, payload: { ...create.payload, quantity: -1 } },
      { ...create, payload: { ...create.payload, quantity: Number.POSITIVE_INFINITY } },
      { ...create, payload: { ...create.payload, minQuantity: -1 } },
      { ...create, payload: { ...create.payload, cost: -1 } },
      { ...create, payload: { ...create.payload, partNumber: 7 } },
      { ...create, payload: { ...create.payload, notes: 7 } },
      { ...create, payload: { ...create.payload, createdAt: new Date(Number.NaN) } },
      { ...create, payload: { ...create.payload, updatedAt: new Date(Number.NaN) } },
      { ...create, payload: { ...create.payload, purchaseDate: new Date(Number.NaN) } },
      { ...create, payload: { ...create.payload, revision: 1 } },
    ];
    for (const operation of invalidOperations) {
      await expect(deliverPartMutation({} as never, operation as never)).rejects.toThrow();
    }
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  test('rejects missing, foreign and invalid Vehicle parents and conflicting creates', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(missing);
    await expect(deliverPartMutation({} as never, create)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce({
      exists: () => true, data: () => ({ userId: 'another-account', lifecycle: 'active' }),
    });
    await expect(deliverPartMutation({} as never, create)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce({
      exists: () => true, data: () => ({ userId: 'account-1', lifecycle: 'archived' }),
    });
    await expect(deliverPartMutation({} as never, create)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce({
      exists: () => true, data: () => ({ userId: 'account-1', vehicleId: 'vehicle-remote-1', createOperationId: 'different-create' }),
    });
    await expect(deliverPartMutation({} as never, create)).rejects.toThrow();
  });

  test('rejects update and delete conflicts while preserving account-wide mutation support', async () => {
    const update = { ...create, operationId: 'part-update-op', operationType: 'update' as const, baseRevision: 1 };
    mocks.get.mockResolvedValueOnce(missing);
    await expect(deliverPartMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ userId: 'another-account' }));
    await expect(deliverPartMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ vehicleId: 'another-vehicle' }));
    await expect(deliverPartMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing({ isDeleted: true })).mockResolvedValueOnce(parent());
    await expect(deliverPartMutation({} as never, update)).rejects.toThrow();

    mocks.get.mockResolvedValueOnce(existing()).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverPartMutation({} as never, update)).rejects.toThrow();

    const accountWideUpdate = {
      ...update,
      remoteId: 'account-wide-part',
      payload: { ...create.payload, vehicleId: undefined, quantity: 5 },
    };
    delete (accountWideUpdate.payload as Record<string, unknown>).vehicleId;
    mocks.get.mockResolvedValueOnce(existing({ vehicleId: undefined })).mockResolvedValueOnce(parent());
    await expect(deliverPartMutation({} as never, accountWideUpdate)).resolves.toEqual({
      revision: 2, alreadyApplied: false,
    });
  });

  test('acknowledges missing Part deletion only after Vehicle deletion is reserved', async () => {
    const deletion = { ...create, operationId: 'part-delete-missing', operationType: 'delete' as const, baseRevision: 0, payload: { vehicleId: 'vehicle-remote-1' } };
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent());
    await expect(deliverPartMutation({} as never, deletion)).rejects.toThrow();
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent('deleting'));
    await expect(deliverPartMutation({} as never, deletion)).resolves.toEqual({ revision: 0, alreadyApplied: true });
  });
});
