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
    delete: vi.fn((reference: { collection: string; id: string }) => {
      documents.delete(key(reference));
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
  deliverReminderTypeMutation,
  ReminderTypeOutboxOperationError,
} from './reminderTypeOutboxAdapter';

const createdAt = new Date('2026-12-27T00:00:00.000Z');
const createOperation = {
  operationId: 'reminder-create-1',
  userId: 'account-1',
  remoteId: 'reminder-1',
  entityType: 'reminderType' as const,
  operationType: 'create' as const,
  createdAt,
  payload: {
    userId: 'account-1',
    name: 'Brake Fluid',
    icon: '🛠️',
    isCustom: true,
    vehicleId: 'vehicle-1',
    defaultIntervalKm: 30000,
  },
};

describe('Reminder Type outbox adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.documents.clear();
    mocks.documents.set('vehicles/vehicle-1', {
      userId: 'account-1',
      lifecycle: 'active',
    });
  });

  test('creates a Vehicle-scoped type with a durable create receipt and acknowledges exact retry', async () => {
    await expect(deliverReminderTypeMutation({} as never, createOperation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.doc).toHaveBeenCalledWith({}, 'reminderTypes', 'reminder-1');
    expect(mocks.transaction.set).toHaveBeenCalledWith(
      { collection: 'reminderTypes', id: 'reminder-1' },
      expect.objectContaining({
        ...createOperation.payload,
        createOperationId: createOperation.operationId,
        lastMutationOperationId: createOperation.operationId,
      }),
    );

    await expect(deliverReminderTypeMutation({} as never, createOperation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.set).toHaveBeenCalledTimes(1);
  });

  test('creates user-wide custom types without a Vehicle parent', async () => {
    const operation = {
      ...createOperation,
      operationId: 'global-create',
      remoteId: 'global-reminder',
      payload: {
        userId: 'account-1',
        name: 'General Service',
        isCustom: true,
      },
    };
    await expect(deliverReminderTypeMutation({} as never, operation)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.get).toHaveBeenCalledTimes(1);
  });

  test('fails closed when an occupied remote ID has no matching create receipt', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      userId: 'account-1',
      createOperationId: 'another-operation',
    });
    await expect(deliverReminderTypeMutation({} as never, createOperation)).rejects.toMatchObject({
      kind: 'conflict',
    });
  });

  test('updates an existing type and acknowledges the exact operation retry', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      ...createOperation.payload,
      createOperationId: createOperation.operationId,
    });
    const update = {
      ...createOperation,
      operationId: 'reminder-update-1',
      operationType: 'update' as const,
      payload: { ...createOperation.payload, name: 'Brake Fluid Service' },
    };
    await expect(deliverReminderTypeMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.update).toHaveBeenCalledWith(
      { collection: 'reminderTypes', id: 'reminder-1' },
      expect.objectContaining({
        name: 'Brake Fluid Service',
        lastMutationOperationId: update.operationId,
      }),
    );

    await expect(deliverReminderTypeMutation({} as never, update)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.update).toHaveBeenCalledTimes(1);
  });

  test('allows an update whose preceding mutation receipt is an explicit dependency', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      ...createOperation.payload,
      createOperationId: createOperation.operationId,
      lastMutationOperationId: 'prior-update',
    });
    const nextUpdate = {
      ...createOperation,
      operationId: 'next-update',
      operationType: 'update' as const,
      dependsOnOperationIds: ['prior-update'],
      payload: { ...createOperation.payload, name: 'Latest name' },
    };

    await expect(deliverReminderTypeMutation({} as never, nextUpdate)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.update).toHaveBeenCalledWith(
      { collection: 'reminderTypes', id: 'reminder-1' },
      expect.objectContaining({ name: 'Latest name' }),
    );
  });

  test('blocks a stale update when a newer mutation receipt is already present', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      ...createOperation.payload,
      createOperationId: createOperation.operationId,
      lastMutationOperationId: 'newer-update-operation',
    });
    const staleUpdate = {
      ...createOperation,
      operationId: 'reminder-update-old',
      operationType: 'update' as const,
      payload: { ...createOperation.payload, name: 'Stale name' },
    };

    await expect(deliverReminderTypeMutation({} as never, staleUpdate)).rejects.toMatchObject({
      kind: 'conflict',
      message: expect.stringContaining('newer mutation receipt'),
    });
    expect(mocks.transaction.update).not.toHaveBeenCalled();
  });

  test('rejects an update with a changed parent or a missing remote record', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      ...createOperation.payload,
      vehicleId: 'another-vehicle',
    });
    await expect(deliverReminderTypeMutation({} as never, {
      ...createOperation,
      operationType: 'update',
    })).rejects.toMatchObject({ kind: 'conflict' });

    mocks.documents.delete('reminderTypes/reminder-1');
    await expect(deliverReminderTypeMutation({} as never, {
      ...createOperation,
      operationType: 'update',
    })).rejects.toMatchObject({ kind: 'conflict' });
  });

  test('requires an active owned Vehicle for create and update', async () => {
    mocks.documents.set('vehicles/vehicle-1', {
      userId: 'another-account',
      lifecycle: 'active',
    });
    await expect(deliverReminderTypeMutation({} as never, createOperation)).rejects.toMatchObject({
      kind: 'conflict',
    });

    mocks.documents.set('vehicles/vehicle-1', {
      userId: 'account-1',
      lifecycle: 'deleting',
    });
    await expect(deliverReminderTypeMutation({} as never, createOperation)).rejects.toMatchObject({
      kind: 'conflict',
    });
  });

  test('deletes a type and acknowledges an absent retry', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      ...createOperation.payload,
      createOperationId: createOperation.operationId,
    });
    const deletion = {
      ...createOperation,
      operationId: 'reminder-delete-1',
      operationType: 'delete' as const,
      payload: { vehicleId: 'vehicle-1' },
    };
    await expect(deliverReminderTypeMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: false,
    });
    expect(mocks.transaction.delete).toHaveBeenCalledWith({
      collection: 'reminderTypes',
      id: 'reminder-1',
    });

    await expect(deliverReminderTypeMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
  });

  test('lets the Vehicle deletion cascade own child cleanup', async () => {
    mocks.documents.set('reminderTypes/reminder-1', {
      ...createOperation.payload,
      createOperationId: createOperation.operationId,
    });
    mocks.documents.set('vehicles/vehicle-1', {
      userId: 'account-1',
      lifecycle: 'deleting',
    });
    const deletion = {
      ...createOperation,
      operationId: 'reminder-delete-while-parent-deletes',
      operationType: 'delete' as const,
      payload: { vehicleId: 'vehicle-1' },
    };
    await expect(deliverReminderTypeMutation({} as never, deletion)).resolves.toEqual({
      status: 'acknowledged',
      alreadyApplied: true,
    });
    expect(mocks.transaction.delete).not.toHaveBeenCalled();
  });

  test('rejects malformed payloads and classifies transient Firestore failures', async () => {
    await expect(deliverReminderTypeMutation({} as never, {
      ...createOperation,
      payload: { ...createOperation.payload, defaultIntervalKm: -1 },
    })).rejects.toBeInstanceOf(ReminderTypeOutboxOperationError);

    mocks.runTransaction.mockRejectedValueOnce(
      Object.assign(new Error('offline'), { code: 'unavailable' }),
    );
    await expect(deliverReminderTypeMutation({} as never, createOperation)).rejects.toMatchObject({
      kind: 'retryable',
    });
  });
});
