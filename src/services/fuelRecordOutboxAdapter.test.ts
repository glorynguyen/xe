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

import { deliverFuelRecordMutation } from './fuelRecordOutboxAdapter';

const createOperation = {
  operationId: 'fuel-create-op',
  userId: 'account-1',
  entityType: 'fuelRecord' as const,
  localId: 'fuel-local-1',
  remoteId: 'fuel-remote-1',
  operationType: 'create' as const,
  createdAt: new Date('2026-01-02T00:00:00.000Z'),
  payload: {
    userId: 'account-1',
    vehicleId: 'vehicle-remote-1',
    date: new Date('2026-01-01T00:00:00.000Z'),
    odometer: 12000,
    liters: 35,
    totalCost: 50,
    fullTank: true,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
  },
};

const missing = { exists: () => false };
const parent = (lifecycle = 'active') => ({
  exists: () => true,
  data: () => ({ userId: 'account-1', lifecycle }),
});

describe('deliverFuelRecordMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockReset();
    mocks.set.mockReset();
    mocks.update.mockReset();
    mocks.runTransaction.mockImplementation(async (_db, callback) => callback(mocks.transaction));
  });

  test('creates a revision-1 Fuel Record with a durable operation receipt', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent());

    await expect(deliverFuelRecordMutation({} as never, createOperation)).resolves.toEqual({
      revision: 1,
      alreadyApplied: false,
    });

    expect(mocks.set).toHaveBeenCalledWith(
      [{}, 'fuelRecords', 'fuel-remote-1'],
      expect.objectContaining({
        userId: 'account-1',
        vehicleId: 'vehicle-remote-1',
        revision: 1,
        createOperationId: 'fuel-create-op',
        lastMutationOperationId: 'fuel-create-op',
        lastMutationRevision: 1,
        isDeleted: false,
      }),
    );
  });

  test('acknowledges an exact retry without writing twice', async () => {
    mocks.get.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        userId: 'account-1',
        vehicleId: 'vehicle-remote-1',
        createOperationId: 'fuel-create-op',
      }),
    });

    await expect(deliverFuelRecordMutation({} as never, createOperation)).resolves.toEqual({
      revision: 1,
      alreadyApplied: true,
    });
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('rejects creation when the parent is deleting', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent('deleting'));

    await expect(deliverFuelRecordMutation({} as never, createOperation)).rejects.toThrow(
      'Vehicle is deleting',
    );
    expect(mocks.set).not.toHaveBeenCalled();
  });

  test('tombstones a Fuel Record with the next revision', async () => {
    mocks.get.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        userId: 'account-1',
        vehicleId: 'vehicle-remote-1',
        revision: 1,
        isDeleted: false,
        createOperationId: 'fuel-create-op',
      }),
    }).mockResolvedValueOnce(parent());

    const operation = {
      ...createOperation,
      operationId: 'fuel-delete-op',
      operationType: 'delete' as const,
      payload: { vehicleId: 'vehicle-remote-1' },
    };
    await expect(deliverFuelRecordMutation({} as never, operation)).resolves.toEqual({
      revision: 2,
      alreadyApplied: false,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      [{}, 'fuelRecords', 'fuel-remote-1'],
      expect.objectContaining({
        isDeleted: true,
        revision: 2,
        lastMutationOperationId: 'fuel-delete-op',
        lastMutationRevision: 2,
      }),
    );
  });

  test('acknowledges a missing child after the parent deletion reservation', async () => {
    mocks.get.mockResolvedValueOnce(missing).mockResolvedValueOnce(parent('deleting'));
    const operation = {
      ...createOperation,
      operationId: 'fuel-delete-op',
      operationType: 'delete' as const,
      payload: { vehicleId: 'vehicle-remote-1' },
    };

    await expect(deliverFuelRecordMutation({} as never, operation)).resolves.toEqual({
      alreadyApplied: true,
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('rejects malformed create payloads before remote access', async () => {
    await expect(deliverFuelRecordMutation({} as never, {
      ...createOperation,
      payload: { ...createOperation.payload, liters: 0 },
    })).rejects.toThrow('liters must be positive');
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });
});
