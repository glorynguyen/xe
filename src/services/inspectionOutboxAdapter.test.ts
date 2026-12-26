import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const state = { exists: false, data: {} as Record<string, unknown> };
  const transaction = {
    get: vi.fn(async () => ({
      exists: () => state.exists,
      data: () => state.data,
    })),
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  return {
    state,
    transaction,
    doc: vi.fn((...args: unknown[]) => ({ args })),
    runTransaction: vi.fn(async (_db: unknown, callback: (tx: typeof transaction) => unknown) => callback(transaction)),
  };
});

vi.mock('firebase/firestore', () => ({
  doc: (...args: unknown[]) => mocks.doc(...args),
  runTransaction: (...args: unknown[]) => mocks.runTransaction(...args),
}));

import { deliverInspectionMutation, InspectionOutboxOperationError } from './inspectionOutboxAdapter';

const base = {
  operationId: 'inspection-op-1',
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
  });

  test('creates checklist state with stable operation receipts and acknowledges same-operation retry', async () => {
    const created = await deliverInspectionMutation({} as never, base);
    expect(created).toEqual({ status: 'acknowledged', alreadyApplied: false });
    expect(mocks.doc).toHaveBeenCalledWith({}, 'inspectionChecklistStates', base.remoteId);
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ...base.payload,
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
    expect(mocks.transaction.set).toHaveBeenCalledTimes(1);

    mocks.state.data = {
      ...base.payload,
      createOperationId: 'different-create-operation',
      lastMutationOperationId: base.operationId,
    };
    await expect(deliverInspectionMutation({} as never, base)).rejects.toThrow(
      'without this operation’s create receipt',
    );
  });

  test('updates only an existing owner-owned checklist with the same Vehicle parent', async () => {
    mocks.state.exists = true;
    mocks.state.data = { userId: 'account-1', vehicleId: 'remote-vehicle-1' };
    const operation = {
      ...base,
      operationId: 'inspection-update-1',
      operationType: 'update' as const,
      payload: { ...base.payload, checkedItems: { brakes: false } },
    };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ checkedItems: { brakes: false }, lastMutationOperationId: operation.operationId }),
    );

    mocks.state.exists = false;
    await expect(deliverInspectionMutation({} as never, operation)).rejects.toThrow(
      'Remote checklist state does not exist',
    );
  });

  test('deletes only an owner-owned matching child and acknowledges an already absent target', async () => {
    const operation = {
      ...base,
      operationType: 'delete' as const,
      payload: { vehicleId: 'remote-vehicle-1' },
    };
    mocks.state.exists = true;
    mocks.state.data = { userId: 'account-1', vehicleId: 'remote-vehicle-1' };
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.delete).toHaveBeenCalled();

    mocks.state.exists = false;
    await expect(deliverInspectionMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
  });

  test('creates Inspection logs at the persisted ID and rejects occupied IDs without matching receipt', async () => {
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
    await expect(deliverInspectionMutation({} as never, operation)).rejects.toThrow(
      'without this operation’s create receipt',
    );
  });

  test('fails closed for foreign owners, changed parents, malformed payloads, and unsupported log updates', async () => {
    mocks.state.exists = true;
    mocks.state.data = { userId: 'account-2', vehicleId: 'remote-vehicle-1' };
    const update = {
      ...base,
      operationType: 'update' as const,
      payload: { ...base.payload },
    };
    await expect(deliverInspectionMutation({} as never, update)).rejects.toBeInstanceOf(
      InspectionOutboxOperationError,
    );
    mocks.state.data = { userId: 'account-1', vehicleId: 'another-vehicle' };
    await expect(deliverInspectionMutation({} as never, update)).rejects.toThrow('different Vehicle parent');

    await expect(deliverInspectionMutation({} as never, {
      ...base,
      payload: { ...base.payload, userId: 'account-2' },
    })).rejects.toThrow('payload owner');

    await expect(deliverInspectionMutation({} as never, {
      ...base,
      entityType: 'inspectionLog',
      remoteId: 'log-1',
      operationType: 'update',
      payload: { userId: 'account-1', vehicleId: 'remote-vehicle-1' },
    } as never)).rejects.toThrow('Inspection log update operations are unsupported');
  });
});
