import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  target: null as Record<string, unknown> | null,
  accountEntries: [] as Array<Record<string, unknown>>,
  dependencies: new Map<string, Record<string, unknown>>(),
  get: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  where: vi.fn(),
  vehicleGet: vi.fn(),
  vehicleUpdate: vi.fn(),
  identityFirst: vi.fn(),
  identityUpdate: vi.fn(),
  partGet: vi.fn(),
  partUpdate: vi.fn(),
  oilChangeGet: vi.fn(),
  oilChangeUpdate: vi.fn(),
}));

vi.mock('./localDb', () => ({
  default: { transaction: mocks.transaction },
  syncOutboxTable: {
    get: mocks.get,
    update: mocks.update,
    where: mocks.where,
  },
  vehiclesTable: {
    get: mocks.vehicleGet,
    update: mocks.vehicleUpdate,
  },
  syncIdentityMapTable: {
    where: () => ({ equals: () => ({ first: mocks.identityFirst }) }),
    update: mocks.identityUpdate,
  },
  partsTable: { get: mocks.partGet, update: mocks.partUpdate },
  oilChangesTable: { get: mocks.oilChangeGet, update: mocks.oilChangeUpdate },
}));

import { blockPendingOutboxOperation, claimOutboxOperation, finishOutboxClaim, renewOutboxClaim } from './outboxLease';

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
    mocks.vehicleGet.mockResolvedValue(undefined);
    mocks.vehicleUpdate.mockResolvedValue(1);
    mocks.identityFirst.mockResolvedValue({ id: 17, userId: 'account-a', remoteRevision: 1 });
    mocks.identityUpdate.mockResolvedValue(1);
    mocks.partGet.mockResolvedValue({ id: 'part-1', userId: 'account-a', syncRevision: 1 });
    mocks.partUpdate.mockResolvedValue(1);
    mocks.oilChangeGet.mockResolvedValue({ id: 7, userId: 'account-a', syncRevision: 1 });
    mocks.oilChangeUpdate.mockResolvedValue(1);
    mocks.transaction.mockImplementation(async (_mode, _table, callback) => callback());
    mocks.where.mockImplementation((index: string) => ({
      equals: (value: string | unknown[]) => ({
        toArray: async () => {
          if (index === 'userId') return mocks.accountEntries;
          if (index === '[userId+status]') {
            const [userId, status] = value as [string, string];
            return mocks.accountEntries.filter((row) => row.userId === userId && row.status === status);
          }
          return [];
        },
        first: async () => index === 'operationId' ? mocks.dependencies.get(value as string) : undefined,
        filter: (predicate: (row: Record<string, unknown>) => boolean) => ({
          toArray: async () => mocks.accountEntries.filter((row) =>
            row.userId === value && predicate(row),
          ),
        }),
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

  test('rejects an invalid sequence before opening a block transaction', async () => {
    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 0,
    })).rejects.toThrow('valid outbox sequence');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  test('blocks an operation with invalid retry timestamp metadata', async () => {
    mocks.target = operation({ nextAttemptAt: 'not-a-date' });
    mocks.accountEntries = [mocks.target];

    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
    })).resolves.toBe('Invalid nextAttemptAt timestamp.');

    expect(mocks.update).toHaveBeenCalledWith(2, {
      status: 'blocked',
      blockedReason: 'Invalid nextAttemptAt timestamp.',
      lastError: 'Invalid nextAttemptAt timestamp.',
    });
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

describe('Vehicle acknowledgement revision reconciliation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    vi.clearAllMocks();
    mocks.target = operation({
      entityType: 'vehicle',
      localId: '7',
      status: 'inFlight',
      claimToken: 'vehicle-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);
    mocks.update.mockResolvedValue(1);
    mocks.vehicleGet.mockResolvedValue({
      id: 7, userId: 'account-a', nickname: 'newer local edit', syncRevision: 1,
    });
    mocks.vehicleUpdate.mockResolvedValue(1);
    mocks.identityFirst.mockResolvedValue({ id: 17, userId: 'account-a', remoteRevision: 1 });
    mocks.identityUpdate.mockResolvedValue(1);
    mocks.partGet.mockResolvedValue({ id: 'part-1', userId: 'account-a', syncRevision: 1 });
    mocks.partUpdate.mockResolvedValue(1);
    mocks.oilChangeGet.mockResolvedValue({ id: 7, userId: 'account-a', syncRevision: 1 });
    mocks.oilChangeUpdate.mockResolvedValue(1);
    mocks.transaction.mockImplementation(async (_mode, _tables, callback) => callback());
  });

  afterEach(() => vi.useRealTimers());

  test('refuses to finish a claim after the originating auth session changes', async () => {
    mocks.target = operation({
      status: 'inFlight',
      sequence: 2,
      claimToken: 'claim-a',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'claim-a',
      isSessionCurrent: () => false,
      status: 'acknowledged',
    })).resolves.toBe(false);

    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('advances only the local acknowledged revision in the same transaction', async () => {
    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'vehicle-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 2 },
    })).resolves.toBe(true);

    expect(mocks.update).toHaveBeenCalledWith(2, expect.objectContaining({
      status: 'acknowledged',
      acknowledgedRevision: 2,
    }));
    expect(mocks.vehicleUpdate).toHaveBeenCalledWith(7, { syncRevision: 2 });
    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 2,
      remoteDeleted: false,
    }));
  });

  test('persists the Vehicle delete tombstone before a later snapshot can recreate the row', async () => {
    mocks.target = operation({
      entityType: 'vehicle',
      localId: '7',
      operationType: 'delete',
      status: 'inFlight',
      claimToken: 'vehicle-delete-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'vehicle-delete-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 3 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 3,
      remoteDeleted: true,
    }));
  });

  test('persists the acknowledged Part revision so a skipped in-flight snapshot cannot roll back local state', async () => {
    mocks.target = operation({
      entityType: 'part',
      localId: 'part-1',
      operationType: 'update',
      status: 'inFlight',
      claimToken: 'part-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'part-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 2 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 2,
      updatedAt: expect.any(Date),
    }));
    expect(mocks.partUpdate).toHaveBeenCalledWith('part-1', { syncRevision: 2 });
  });

  test('persists a Fuel tombstone on delete ACK even when parent cascade supplies no revision', async () => {
    mocks.target = operation({
      entityType: 'fuelRecord',
      localId: 'fuel-1',
      operationType: 'delete',
      status: 'inFlight',
      claimToken: 'fuel-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'fuel-lease',
      status: 'acknowledged',
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteDeleted: true,
      updatedAt: expect.any(Date),
    }));
    expect(mocks.identityUpdate.mock.calls[0][1]).not.toHaveProperty('remoteRevision');
  });

  test('persists a Maintenance Record delete tombstone with its acknowledged revision', async () => {
    mocks.target = operation({
      entityType: 'maintenanceRecord',
      localId: 'record-1',
      operationType: 'delete',
      status: 'inFlight',
      claimToken: 'maintenance-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'maintenance-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 4 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 4,
      remoteDeleted: true,
    }));
  });

  test('persists the server-acknowledged Vehicle Document revision on update ACK', async () => {
    const updatedAt = new Date('2026-12-27T10:01:00.000Z');
    mocks.target = operation({
      entityType: 'vehicleDocument',
      localId: 'document-1',
      operationType: 'update',
      payload: { updatedAt },
      status: 'inFlight',
      claimToken: 'document-update-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'document-update-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 5 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 5,
    }));
  });

  test('persists the server-acknowledged Vehicle Document revision and delete tombstone', async () => {
    mocks.target = operation({
      entityType: 'vehicleDocument',
      localId: 'document-1',
      operationType: 'delete',
      status: 'inFlight',
      claimToken: 'document-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'document-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 7 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 7,
      remoteDeleted: true,
    }));
  });

  test('persists a Maintenance Record delete tombstone with its acknowledged revision', async () => {
    mocks.target = operation({
      entityType: 'maintenanceRecord',
      localId: 'record-1',
      operationType: 'delete',
      status: 'inFlight',
      claimToken: 'maintenance-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'maintenance-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 4 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 4,
      remoteDeleted: true,
    }));
  });

  test('persists a Vehicle Document delete tombstone when its adapter has no numeric revision', async () => {
    mocks.target = operation({
      entityType: 'vehicleDocument',
      localId: 'document-1',
      operationType: 'delete',
      status: 'inFlight',
      claimToken: 'document-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'document-lease',
      status: 'acknowledged',
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteDeleted: true,
    }));
  });

  test('advances the Legacy Oil Change revision and preserves its numeric local key', async () => {
    mocks.target = operation({
      entityType: 'oilChange',
      localId: '7',
      operationType: 'update',
      status: 'inFlight',
      claimToken: 'oil-lease',
      leaseExpiresAt: new Date('2026-12-27T10:02:00.000Z'),
    });
    mocks.get.mockResolvedValue(mocks.target);

    await expect(finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'oil-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 3 },
    })).resolves.toBe(true);

    expect(mocks.identityUpdate).toHaveBeenCalledWith(17, expect.objectContaining({
      remoteRevision: 3,
    }));
    expect(mocks.oilChangeUpdate).toHaveBeenCalledWith(7, { syncRevision: 3 });
  });

  test('never updates a local row owned by another account', async () => {
    mocks.vehicleGet.mockResolvedValue({
      id: 7, userId: 'account-b', nickname: 'foreign', syncRevision: 0,
    });
    await finishOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'vehicle-lease',
      status: 'acknowledged',
      updates: { acknowledgedRevision: 2 },
    });
    expect(mocks.vehicleUpdate).not.toHaveBeenCalled();
  });
});

describe('outbox lease transaction clock and fencing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    vi.clearAllMocks();
    const source = operation({ status: 'pending', sequence: 2 });
    mocks.target = source;
    mocks.accountEntries = [source];
    mocks.get.mockImplementation(async () => mocks.target);
    mocks.update.mockResolvedValue(1);
    mocks.transaction.mockImplementation(async (_mode, _table, callback) => callback());
    mocks.where.mockImplementation((index: string) => ({
      equals: (value: string | unknown[]) => ({
        toArray: async () => {
          if (index === 'userId') return mocks.accountEntries;
          if (index === '[userId+status]') {
            const [userId, status] = value as [string, string];
            return mocks.accountEntries.filter((row) => row.userId === userId && row.status === status);
          }
          return [];
        },
        first: async () => index === 'operationId' ? mocks.dependencies.get(value as string) : undefined,
        filter: (predicate: (row: Record<string, unknown>) => boolean) => ({
          toArray: async () => mocks.accountEntries.filter((row) =>
            row.userId === value && predicate(row),
          ),
        }),
      }),
    }));
  });

  afterEach(() => vi.useRealTimers());

  test('releases an expired out-of-scope entity lease without dispatching it', async () => {
    const expiredMaintenance = operation({
      sequence: 1,
      operationId: 'maintenance-op',
      entityType: 'maintenanceRecord',
      status: 'inFlight',
      claimToken: 'old-maintenance-claim',
      leaseExpiresAt: new Date('2026-12-27T09:59:00.000Z'),
    });
    const vehicle = operation({
      sequence: 2,
      operationId: 'vehicle-op',
      entityType: 'vehicle',
      status: 'pending',
      localId: 'vehicle-1',
    });
    mocks.target = vehicle;
    mocks.accountEntries = [expiredMaintenance, vehicle];
    mocks.get.mockResolvedValue(vehicle);

    await expect(claimOutboxOperation({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'vehicle-claim',
      leaseDurationMs: 60_000,
      allowedEntityTypes: ['vehicle'],
    })).resolves.toMatchObject({ sequence: 2, operationId: 'vehicle-op' });

    expect(mocks.update).toHaveBeenCalledWith(1, {
      status: 'pending',
      claimToken: undefined,
      claimedAt: undefined,
      leaseExpiresAt: undefined,
    });
    expect(mocks.update).toHaveBeenCalledWith(2, expect.objectContaining({
      status: 'inFlight',
      claimToken: 'vehicle-claim',
    }));
  });

  test('orders multiple expired out-of-scope leases before releasing them', async () => {
    const later = operation({
      sequence: 2, operationId: 'maintenance-later', entityType: 'maintenanceRecord',
      status: 'inFlight', leaseExpiresAt: new Date('2026-12-27T09:58:00.000Z'),
    });
    const earlier = operation({
      sequence: 1, operationId: 'maintenance-earlier', entityType: 'maintenanceRecord',
      status: 'inFlight', leaseExpiresAt: new Date('2026-12-27T09:59:00.000Z'),
    });
    const vehicle = operation({ sequence: 3, entityType: 'vehicle', localId: 'vehicle-3' });
    mocks.target = vehicle;
    mocks.accountEntries = [later, earlier, vehicle];
    mocks.get.mockResolvedValue(vehicle);

    await expect(claimOutboxOperation({
      userId: 'account-a', sequence: 3, claimToken: 'vehicle-claim',
      leaseDurationMs: 60_000, allowedEntityTypes: ['vehicle'],
    })).resolves.toMatchObject({ sequence: 3, operationId: 'child-op' });

    expect(mocks.update.mock.calls.slice(0, 2).map(([sequence]) => sequence)).toEqual([1, 2]);
  });

  test('claims using transaction time after waiting, not the stale caller timestamp', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mocks.transaction.mockImplementation(async (_mode, _table, callback) => {
      await gate;
      return callback();
    });
    const pending = claimOutboxOperation({
      userId: 'account-a', sequence: 2, claimToken: 'claim-a', leaseDurationMs: 60_000,
    });
    await Promise.resolve();
    vi.setSystemTime(new Date('2026-12-27T10:05:00.000Z'));
    release();
    const claim = await pending;
    expect(claim?.claimedAt).toEqual(new Date('2026-12-27T10:05:00.000Z'));
    expect(claim?.leaseExpiresAt).toEqual(new Date('2026-12-27T10:06:00.000Z'));
  });

  test('does not finish a lease that expires while the transaction is waiting', async () => {
    mocks.target = operation({ status: 'inFlight', claimToken: 'claim-a',
      leaseExpiresAt: new Date('2026-12-27T10:00:30.000Z') });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mocks.transaction.mockImplementation(async (_mode, _table, callback) => { await gate; return callback(); });
    const pending = finishOutboxClaim({
      userId: 'account-a', sequence: 2, claimToken: 'claim-a', status: 'acknowledged',
    });
    await Promise.resolve();
    vi.setSystemTime(new Date('2026-12-27T10:01:00.000Z'));
    release();
    await expect(pending).resolves.toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('does not renew a lease that expires while the transaction is waiting', async () => {
    mocks.target = operation({ status: 'inFlight', claimToken: 'claim-a',
      leaseExpiresAt: new Date('2026-12-27T10:00:30.000Z') });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mocks.transaction.mockImplementation(async (_mode, _table, callback) => { await gate; return callback(); });
    const pending = renewOutboxClaim({
      userId: 'account-a', sequence: 2, claimToken: 'claim-a', leaseDurationMs: 60_000,
    });
    await Promise.resolve();
    vi.setSystemTime(new Date('2026-12-27T10:01:00.000Z'));
    release();
    await expect(pending).resolves.toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('treats invalid inFlight lease expiry as an account-blocking lease', async () => {
    const invalidLease = operation({ sequence: 1, operationId: 'invalid-lease',
      status: 'inFlight', leaseExpiresAt: new Date(Number.NaN) });
    mocks.accountEntries = [invalidLease, operation({sequence: 2})];
    mocks.target = operation({sequence: 2});
    await expect(claimOutboxOperation({
      userId: 'account-a', sequence: 2, claimToken: 'claim-b', leaseDurationMs: 60_000,
    })).resolves.toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  test('fences claim, renew, and block transactions when the originating session is stale', async () => {
    mocks.target = operation({ status: 'pending', sequence: 2 });
    mocks.accountEntries = [mocks.target];
    mocks.get.mockResolvedValue(mocks.target);
    mocks.transaction.mockImplementation(async (_mode, _tables, callback) => callback());

    await expect(claimOutboxOperation({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'stale-claim',
      leaseDurationMs: 60_000,
      isSessionCurrent: () => false,
    })).resolves.toBeNull();

    await expect(renewOutboxClaim({
      userId: 'account-a',
      sequence: 2,
      claimToken: 'stale-claim',
      leaseDurationMs: 60_000,
      isSessionCurrent: () => false,
    })).resolves.toBe(false);

    await expect(blockPendingOutboxOperation({
      userId: 'account-a',
      sequence: 2,
      isSessionCurrent: () => false,
    })).resolves.toBeNull();

    expect(mocks.update).not.toHaveBeenCalled();
  });

});
