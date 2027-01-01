import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const state = { exists: false, data: {} as Record<string, unknown> };
  const vehicleState = { exists: true, data: { userId: 'account-1', lifecycle: 'active' } as Record<string, unknown> };
  const transaction = {
    get: vi.fn(async (reference: { args?: unknown[] }) => {
      if (reference.args?.[1] === 'vehicles') {
        return { exists: () => vehicleState.exists, data: () => vehicleState.data };
      }
      return { exists: () => state.exists, data: () => state.data };
    }),
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  return {
    state,
    vehicleState,
    transaction,
    doc: vi.fn((...args: unknown[]) => ({ args })),
    runTransaction: vi.fn(async (_db: unknown, callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    serverTimestamp: vi.fn(() => 'server-timestamp'),
  };
});

vi.mock('firebase/firestore', () => ({
  doc: (...args: unknown[]) => mocks.doc(...args),
  runTransaction: (db: unknown, callback: (tx: typeof mocks.transaction) => unknown) =>
    mocks.runTransaction(db, callback),
  serverTimestamp: () => mocks.serverTimestamp(),
}));

import { deliverInspectionMutation } from './inspectionOutboxAdapter';

const base = {
  operationId: 'inspection-op-1',
  createdAt: new Date('2026-12-26T00:00:00.000Z'),
  userId: 'account-1',
  entityType: 'inspectionChecklistState' as const,
  remoteId: 'account-1_remote-vehicle-1',
  operationType: 'create' as const,
  payload: {
    userId: 'account-1',
    vehicleId: 'remote-vehicle-1',
    checkedItems: { brakes: true },
    updatedAt: new Date('2026-12-26T00:00:00.000Z'),
  },
};

describe('Inspection outbox adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.exists = false;
    mocks.state.data = {};
    mocks.vehicleState.exists = true;
    mocks.vehicleState.data = { userId: 'account-1', lifecycle: 'active' };
  });

  test('creates checklist state and acknowledges its exact create receipt on retry', async () => {
    await expect(deliverInspectionMutation({} as never, base)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.doc).toHaveBeenCalledWith({}, 'inspectionChecklistStates', base.remoteId);
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ...base.payload,
        updatedAt: 'server-timestamp',
        isDeleted: false,
        createOperationId: base.operationId,
        lastMutationOperationId: base.operationId,
      }),
    );

    mocks.state.exists = true;
    mocks.state.data = {
      ...base.payload,
      createOperationId: base.operationId,
      lastMutationOperationId: base.operationId,
    };
    await expect(deliverInspectionMutation({} as never, base)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
  });

  test('upserts checklist state and does not overwrite a newer remote version', async () => {
    const operation = {
      ...base,
      operationId: 'inspection-update-1',
      operationType: 'update' as const,
      payload: { ...base.payload, checkedItems: { brakes: false } },
    };
    mocks.state.exists = true;
    mocks.state.data = {
      userId: 'account-1',
      vehicleId: 'remote-vehicle-1',
      updatedAt: new Date('2026-12-25T00:00:00.000Z'),
    };

    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ checkedItems: { brakes: false }, isDeleted: false, lastMutationOperationId: operation.operationId }),
      { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'updatedAt', 'isDeleted', 'lastMutationOperationId'] },
    );

    mocks.state.data = {
      userId: 'account-1',
      vehicleId: 'remote-vehicle-1',
      updatedAt: new Date('2026-12-27T00:00:00.000Z'),
      checkedItems: { brakes: true },
      createOperationId: 'original-create',
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.set).toHaveBeenCalledTimes(1);
  });

  test('allows update to recreate a deleted checklist and protects newer state from stale delete', async () => {
    const update = {
      ...base,
      operationId: 'offline-update-after-delete',
      operationType: 'update' as const,
      payload: { ...base.payload, checkedItems: { brakes: false }, updatedAt: new Date('2026-12-27T00:00:00.000Z') },
    };
    await expect(deliverInspectionMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });

    const staleDelete = {
      ...base,
      operationType: 'delete' as const,
      createdAt: new Date('2026-12-26T12:00:00.000Z'),
      payload: { vehicleId: 'remote-vehicle-1' },
    };
    mocks.state.exists = true;
    mocks.state.data = {
      userId: 'account-1',
      vehicleId: 'remote-vehicle-1',
      updatedAt: new Date('2026-12-27T00:00:00.000Z'),
    };
    await expect(deliverInspectionMutation({} as never, staleDelete)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.delete).not.toHaveBeenCalled();
  });

  test('writes a checklist tombstone and acknowledges its exact retry', async () => {
    const operation = {
      ...base,
      operationType: 'delete' as const,
      payload: { vehicleId: 'remote-vehicle-1' },
    };
    mocks.state.exists = true;
    mocks.state.data = {
      userId: 'account-1',
      vehicleId: 'remote-vehicle-1',
      updatedAt: new Date('2026-12-25T00:00:00.000Z'),
      createOperationId: 'original-create',
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: 'account-1',
        vehicleId: 'remote-vehicle-1',
        checkedItems: {},
        isDeleted: true,
        lastMutationOperationId: operation.operationId,
      }),
      { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt', 'lastMutationOperationId'] },
    );
    expect(mocks.transaction.delete).not.toHaveBeenCalled();

    mocks.state.data = {
      userId: 'account-1',
      vehicleId: 'remote-vehicle-1',
      isDeleted: true,
      updatedAt: operation.createdAt,
      lastMutationOperationId: operation.operationId,
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
  });

  test('stale create retry cannot resurrect a checklist tombstoned by a later delete', async () => {
    const staleCreate = {
      ...base,
      payload: { ...base.payload, updatedAt: new Date('2026-12-25T00:00:00.000Z') },
    };
    mocks.state.exists = true;
    mocks.state.data = {
      userId: 'account-1',
      vehicleId: 'remote-vehicle-1',
      isDeleted: true,
      updatedAt: new Date('2026-12-26T00:00:00.000Z'),
      createOperationId: 'another-create',
      lastMutationOperationId: 'later-delete',
    };
    await expect(deliverInspectionMutation({} as never, staleCreate)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.set).not.toHaveBeenCalled();
  });

  test('acknowledges a missing checklist delete when its Vehicle is already deleting', async () => {
    const operation = {
      ...base,
      operationType: 'delete' as const,
      payload: { vehicleId: 'remote-vehicle-1' },
    };
    mocks.vehicleState.data = {
      userId: 'account-1',
      lifecycle: 'deleting',
      deleteOperationId: 'delete-from-another-device',
    };

    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.set).not.toHaveBeenCalled();
  });

  test('creates Inspection logs and rejects occupied IDs without their create receipt', async () => {
    const operation = {
      ...base,
      entityType: 'inspectionLog' as const,
      remoteId: 'inspection-log-uuid',
      operationType: 'create' as const,
      payload: {
        userId: 'account-1',
        vehicleId: 'remote-vehicle-1',
        vehicleName: 'Test vehicle',
        date: new Date('2026-12-26T00:00:00.000Z'),
        itemCount: 2,
        totalItems: 10,
      },
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.doc).toHaveBeenCalledWith({}, 'inspectionLogs', operation.remoteId);

    mocks.state.exists = true;
    mocks.state.data = { userId: 'account-1', vehicleId: 'remote-vehicle-1' };
    await expect(deliverInspectionMutation({} as never, operation)).rejects.toMatchObject({
      kind: 'conflict',
    });
  });

  test('writes a versioned Inspection log tombstone and acknowledges retries without physical deletion', async () => {
    const operation = {
      ...base,
      entityType: 'inspectionLog' as const,
      remoteId: 'inspection-log-uuid',
      operationType: 'delete' as const,
      payload: { vehicleId: 'remote-vehicle-1' },
    };
    mocks.state.exists = true;
    mocks.state.data = {
      userId: 'account-1', vehicleId: 'remote-vehicle-1',
      createOperationId: 'log-create', isDeleted: false,
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        isDeleted: true,
        updatedAt: 'server-timestamp',
        lastMutationOperationId: operation.operationId,
      }),
      { mergeFields: ['isDeleted', 'updatedAt', 'lastMutationOperationId'] },
    );
    expect(mocks.transaction.delete).not.toHaveBeenCalled();

    mocks.state.data = {
      userId: 'account-1', vehicleId: 'remote-vehicle-1',
      createOperationId: 'log-create', isDeleted: true,
      lastMutationOperationId: operation.operationId,
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });

    const missingDelete = { ...operation, operationId: 'delete-missing-log' };
    mocks.state.exists = false;
    await expect(deliverInspectionMutation({} as never, missingDelete)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.set).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: 'account-1',
        vehicleId: 'remote-vehicle-1',
        isDeleted: true,
        updatedAt: 'server-timestamp',
        lastMutationOperationId: missingDelete.operationId,
      }),
    );
  });

  test('does not create an Inspection Log tombstone after Vehicle cascade reservation', async () => {
    const operation = {
      ...base,
      entityType: 'inspectionLog' as const,
      remoteId: 'inspection-log-uuid',
      operationType: 'delete' as const,
      payload: { vehicleId: 'remote-vehicle-1' },
    };
    mocks.state.exists = false;
    mocks.vehicleState.data = {
      userId: 'account-1',
      lifecycle: 'deleting',
      deleteOperationId: 'vehicle-delete-op',
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.set).not.toHaveBeenCalled();
  });

  test('rejects Invalid Date and classifies validation, ownership and transient errors', async () => {
    await expect(deliverInspectionMutation({} as never, {
      ...base,
      payload: { ...base.payload, updatedAt: new Date('invalid') },
    })).rejects.toMatchObject({ kind: 'permanent' });

    mocks.state.exists = true;
    mocks.state.data = { userId: 'account-2', vehicleId: 'remote-vehicle-1' };
    await expect(deliverInspectionMutation({} as never, {
      ...base,
      operationType: 'update',
    })).rejects.toMatchObject({ kind: 'conflict' });

    mocks.runTransaction.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await expect(deliverInspectionMutation({} as never, base)).rejects.toMatchObject({
      kind: 'ambiguous',
    });
  });

  test('rejects unsupported Inspection log updates before entering the transaction', async () => {
    await expect(deliverInspectionMutation({} as never, {
      ...base,
      entityType: 'inspectionLog',
      remoteId: 'log-1',
      operationType: 'update',
      payload: { userId: 'account-1', vehicleId: 'remote-vehicle-1' },
    } as never)).rejects.toThrow('Inspection log update operations are unsupported');
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });
});
