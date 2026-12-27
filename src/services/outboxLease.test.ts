import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  target: null as Record<string, unknown> | null,
  accountEntries: [] as Array<Record<string, unknown>>,
  dependencies: new Map<string, Record<string, unknown>>(),
  get: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  where: vi.fn(),
}));

vi.mock('./localDb', () => ({
  default: { transaction: mocks.transaction },
  syncOutboxTable: {
    get: mocks.get,
    update: mocks.update,
    where: mocks.where,
  },
}));

import { blockPendingOutboxOperation } from './outboxLease';

function operation(overrides: Record<string, unknown> = {}) {
  return {
    sequence: 2,
    operationId: 'child-op',
    userId: 'account-a',
    entityType: 'maintenanceRecord',
    localId: 'record-1',
    remoteId: 'remote-record-1',
    operationType: 'create',
    payload: {},
    createdAt: new Date('2026-12-27T00:00:00.000Z'),
    status: 'pending',
    attemptCount: 0,
    ...overrides,
  };
}

describe('blockPendingOutboxOperation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.target = operation();
    mocks.accountEntries = [mocks.target];
    mocks.dependencies = new Map();
    mocks.get.mockImplementation(async () => mocks.target);
    mocks.update.mockResolvedValue(1);
    mocks.transaction.mockImplementation(async (_mode, _table, callback) => callback());
    mocks.where.mockImplementation((index: string) => ({
      equals: (value: string) => ({
        toArray: async () => index === 'userId' ? mocks.accountEntries : [],
        first: async () => index === 'operationId' ? mocks.dependencies.get(value) : undefined,
      }),
    }));
  });

  test('persists a missing dependency as blocked', async () => {
    mocks.target = operation({ dependsOnOperationIds: ['missing-op'] });
    mocks.accountEntries = [mocks.target];

    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
      now: new Date('2026-12-27T01:00:00.000Z'),
    })).resolves.toBe('Missing dependency: missing-op');

    expect(mocks.update).toHaveBeenCalledWith(2, expect.objectContaining({
      status: 'blocked',
      blockedReason: 'Missing dependency: missing-op',
      lastError: 'Missing dependency: missing-op',
    }));
  });

  test('leaves unresolved dependencies pending for a later replay', async () => {
    const dependency = operation({
      sequence: 1,
      operationId: 'parent-op',
      entityType: 'vehicle',
      localId: 'vehicle-1',
      status: 'inFlight',
    });
    mocks.target = operation({ dependsOnOperationIds: ['parent-op'] });
    mocks.accountEntries = [dependency, mocks.target];
    mocks.dependencies.set('parent-op', dependency);

    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
    })).resolves.toBeNull();

    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('does not modify another account or a non-pending operation', async () => {
    mocks.target = operation({ userId: 'account-b', dependsOnOperationIds: ['missing-op'] });

    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
    })).resolves.toBeNull();

    expect(mocks.update).not.toHaveBeenCalled();

    mocks.target = operation({ status: 'inFlight', dependsOnOperationIds: ['missing-op'] });
    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
    })).resolves.toBeNull();

    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('blocks later same-entity work behind a blocked earlier operation', async () => {
    const earlier = operation({
      sequence: 1,
      operationId: 'earlier-op',
      status: 'blocked',
    });
    mocks.target = operation();
    mocks.accountEntries = [earlier, mocks.target];

    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
    })).resolves.toBe('Earlier entity operation is blocked: earlier-op');

    expect(mocks.update).toHaveBeenCalledWith(2, expect.objectContaining({
      status: 'blocked',
      blockedReason: 'Earlier entity operation is blocked: earlier-op',
    }));
  });
});
