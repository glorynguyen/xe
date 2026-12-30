import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentUser: { uid: 'u1' } as { uid: string } | null,
  entries: [] as Array<Record<string, unknown>>,
  get: vi.fn(),
  blockPending: vi.fn(),
  claim: vi.fn(),
  finish: vi.fn(),
  renew: vi.fn(),
  vehicle: vi.fn(),
  vehicleDelete: vi.fn(),
  maintenance: vi.fn(),
  reminderType: vi.fn(),
  inspection: vi.fn(),
  vehicleDocument: vi.fn(),
  fuelRecord: vi.fn(),
  part: vi.fn(),
  oilChange: vi.fn(),
}));

vi.mock('./firebase', () => ({
  auth: { get currentUser() { return mocks.currentUser; } },
  db: {},
}));
vi.mock('./localDb', () => ({
  syncOutboxTable: {
    where: (index: string) => ({
      equals: (key: unknown) => ({
        toArray: async () => mocks.entries.filter((entry) => {
          if (index === 'userId') return entry.userId === key;
          const [userId, status] = key as [string, string];
          return entry.userId === userId && entry.status === status;
        }),
      }),
    }),
    get: mocks.get,
  },
}));
vi.mock('./outboxLease', () => ({
  blockPendingOutboxOperation: mocks.blockPending,
  claimOutboxOperation: mocks.claim,
  finishOutboxClaim: mocks.finish,
  renewOutboxClaim: mocks.renew,
}));
vi.mock('./vehicleOutboxAdapter', () => ({ deliverVehicleMutation: mocks.vehicle }));
vi.mock('./vehicleDeleteOutboxAdapter', () => ({ deliverVehicleDelete: mocks.vehicleDelete }));
vi.mock('./maintenanceRecordOutboxAdapter', () => ({ deliverMaintenanceRecordMutation: mocks.maintenance }));
vi.mock('./reminderTypeOutboxAdapter', () => ({ deliverReminderTypeMutation: mocks.reminderType }));
vi.mock('./inspectionOutboxAdapter', () => ({ deliverInspectionMutation: mocks.inspection }));
vi.mock('./vehicleDocumentOutboxAdapter', () => ({ deliverVehicleDocumentMutation: mocks.vehicleDocument }));
vi.mock('./fuelRecordOutboxAdapter', () => ({ deliverFuelRecordMutation: mocks.fuelRecord }));
vi.mock('./partOutboxAdapter', () => ({ deliverPartMutation: mocks.part }));
vi.mock('./oilChangeOutboxAdapter', () => ({ deliverOilChangeMutation: mocks.oilChange }));

import { processAccountSyncOutbox, processSyncOutbox, processVehicleSyncOutbox } from './syncOutboxWorker';
import { advanceAuthSessionGeneration } from './authSession';

function entry(overrides: Record<string, unknown> = {}) {
  return {
    sequence: 1,
    operationId: 'op-1',
    userId: 'u1',
    entityType: 'vehicle',
    localId: '1',
    remoteId: 'remote-1',
    operationType: 'create',
    payload: { nickname: 'Daily' },
    createdAt: new Date('2026-12-27T00:00:00Z'),
    status: 'pending',
    attemptCount: 0,
    ...overrides,
  };
}

function claimedEntry(source = entry()) {
  return { ...source, status: 'inFlight', claimToken: 'lease-1', leaseExpiresAt: new Date(Date.now() + 120000) };
}

describe('account-scoped sync outbox worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentUser = { uid: 'u1' };
    mocks.entries = [entry()];
    mocks.get.mockImplementation(async () => claimedEntry());
    mocks.blockPending.mockResolvedValue(null);
    mocks.claim.mockResolvedValue({
      sequence: 1, operationId: 'op-1', userId: 'u1', claimToken: 'lease-1',
      claimedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 120000),
    });
    mocks.finish.mockResolvedValue(true);
    mocks.renew.mockResolvedValue(true);
    mocks.vehicle.mockResolvedValue({ status: 'acknowledged', revision: 1 });
    mocks.vehicleDelete.mockResolvedValue({ status: 'acknowledged' });
    mocks.maintenance.mockResolvedValue({ status: 'acknowledged', revision: 2 });
    mocks.reminderType.mockResolvedValue({ status: 'acknowledged' });
    mocks.inspection.mockResolvedValue({ status: 'acknowledged' });
    mocks.vehicleDocument.mockResolvedValue({ status: 'acknowledged', revision: 2 });
    mocks.fuelRecord.mockResolvedValue({ revision: 1, alreadyApplied: false });
    mocks.part.mockResolvedValue({ revision: 1, alreadyApplied: false });
    mocks.oilChange.mockResolvedValue({ revision: 1, alreadyApplied: false });
  });

  test('respects the ten-operation batch limit when the queue is larger', async () => {
    mocks.entries = Array.from({ length: 12 }, (_, index) =>
      entry({ sequence: index + 1, operationId: `vehicle-${index + 1}`, localId: String(index + 1) }),
    );
    const claimedSequences: number[] = [];
    mocks.claim.mockImplementation(async ({ sequence }: { sequence: number }) => {
      claimedSequences.push(sequence);
      return {
        sequence, operationId: `vehicle-${sequence}`, userId: 'u1', claimToken: 'lease-1',
        claimedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 120_000),
      };
    });
    mocks.get.mockImplementation(async (sequence: number) =>
      claimedEntry(entry({ sequence, operationId: `vehicle-${sequence}`, localId: String(sequence) })),
    );

    await expect(processVehicleSyncOutbox('u1')).resolves.toMatchObject({
      claimed: 10, completed: 10,
    });
    expect(claimedSequences).toHaveLength(10);
  });

  test('Vehicle-only replay never dispatches pending non-Vehicle operations', async () => {
    mocks.entries = [
      entry({ sequence: 1 }),
      entry({ sequence: 2, entityType: 'maintenanceRecord', localId: 'record-2' }),
    ];

    await expect(processVehicleSyncOutbox('u1')).resolves.toMatchObject({
      claimed: 1,
      completed: 1,
      blocked: 0,
    });
    expect(mocks.vehicle).toHaveBeenCalledTimes(1);
    expect(mocks.maintenance).not.toHaveBeenCalled();
    expect(mocks.claim).toHaveBeenCalledTimes(1);
  });

  test('account replay dispatches enabled Vehicle, ReminderType, Maintenance Record, Inspection, Vehicle Document, Fuel Record, Parts and legacy Oil Change work', async () => {
    mocks.entries = [
      entry({ sequence: 1, entityType: 'vehicle' }),
      entry({ sequence: 2, entityType: 'reminderType', localId: 'custom-type' }),
      entry({ sequence: 3, entityType: 'maintenanceRecord', localId: 'record-3' }),
      entry({ sequence: 4, entityType: 'inspectionChecklistState', localId: 'inspection-checklist-4' }),
      entry({ sequence: 5, entityType: 'inspectionLog', localId: 'inspection-log-5' }),
      entry({ sequence: 6, entityType: 'vehicleDocument', localId: 'document-6' }),
      entry({ sequence: 7, entityType: 'fuelRecord', localId: 'fuel-7' }),
      entry({ sequence: 8, entityType: 'part', localId: 'part-8' }),
      entry({ sequence: 9, entityType: 'oilChange', localId: 'oil-9' }),
    ];
    mocks.get.mockImplementation(async (sequence: number) => {
      const source = mocks.entries.find((item) => item.sequence === sequence)!;
      return claimedEntry(source as ReturnType<typeof entry>);
    });
    mocks.claim.mockImplementation(async ({ sequence }: { sequence: number }) => ({
      sequence, operationId: `op-${sequence}`, userId: 'u1', claimToken: 'lease-1',
      claimedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 120000),
    }));

    await expect(processAccountSyncOutbox('u1', 10)).resolves.toMatchObject({
      claimed: 9, completed: 9, blocked: 0,
    });
    expect(mocks.vehicle).toHaveBeenCalledTimes(1);
    expect(mocks.reminderType).toHaveBeenCalledTimes(1);
    expect(mocks.maintenance).toHaveBeenCalledTimes(1);
    expect(mocks.inspection).toHaveBeenCalledTimes(2);
    expect(mocks.vehicleDocument).toHaveBeenCalledTimes(1);
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      sequence: 6,
      status: 'acknowledged',
      updates: expect.objectContaining({ acknowledgedRevision: 2 }),
    }));
    expect(mocks.fuelRecord).toHaveBeenCalledTimes(1);
    expect(mocks.part).toHaveBeenCalledTimes(1);
    expect(mocks.oilChange).toHaveBeenCalledTimes(1);
    expect(mocks.claim).toHaveBeenCalledTimes(9);
  });

  test('refuses to inspect or claim work for a different authenticated account', async () => {
    mocks.currentUser = { uid: 'u2' };
    await expect(processSyncOutbox('u1')).rejects.toThrow('matching authenticated account');
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  test('marks structurally invalid dependencies blocked without attempting delivery', async () => {
    mocks.blockPending.mockResolvedValue('Missing dependency: missing-op');
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({
      blocked: 1, claimed: 0, completed: 0,
    });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.vehicle).not.toHaveBeenCalled();
  });

  test('skips a waiting operation and continues to independent work in the same batch', async () => {
    mocks.entries = [
      entry({ sequence: 1, operationId: 'waiting-op', dependsOnOperationIds: ['parent-op'] }),
      entry({ sequence: 2, operationId: 'independent-op', localId: '2' }),
    ];
    mocks.claim
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        sequence: 2, operationId: 'independent-op', userId: 'u1', claimToken: 'lease-1',
        claimedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 120000),
      });

    await expect(processSyncOutbox('u1', 1)).resolves.toMatchObject({
      considered: 2, claimed: 1, completed: 1, skipped: 1,
    });

    expect(mocks.claim).toHaveBeenCalledTimes(2);
    expect(mocks.vehicle).toHaveBeenCalledTimes(1);
  });

  test('recovers expired in-scope leases before claiming newer pending work', async () => {
    const pending = entry({ sequence: 1, operationId: 'pending-first' });
    const expired = entry({
      sequence: 2,
      operationId: 'expired-second',
      status: 'inFlight',
      claimToken: 'expired-claim',
      leaseExpiresAt: new Date(Date.now() - 1_000),
    });
    mocks.entries = [pending, expired];
    const claimOrder: number[] = [];
    mocks.claim.mockImplementation(async ({ sequence }: { sequence: number }) => {
      claimOrder.push(sequence);
      return {
        sequence, operationId: sequence === 2 ? 'expired-second' : 'pending-first',
        userId: 'u1', claimToken: 'lease-1', claimedAt: new Date(),
        leaseExpiresAt: new Date(Date.now() + 120_000),
      };
    });
    mocks.get.mockImplementation(async (sequence: number) =>
      claimedEntry(sequence === 2 ? expired : pending),
    );

    await processVehicleSyncOutbox('u1', 1);
    expect(claimOrder[0]).toBe(2);
  });

  test('claims and acknowledges a Vehicle create with its remote revision', async () => {
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({
      considered: 1, claimed: 1, completed: 1, retried: 0, blocked: 0, skipped: 0, stale: 0,
    });
    expect(mocks.vehicle).toHaveBeenCalledWith({}, expect.objectContaining({
      entityType: 'vehicle', operationType: 'create', remoteId: 'remote-1',
    }));
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'acknowledged',
      updates: expect.objectContaining({ acknowledgedRevision: 1 }),
    }));
  });

  test('dispatches Vehicle deletes through the tombstone cascade adapter', async () => {
    mocks.entries = [entry({ operationType: 'delete' })];
    mocks.get.mockResolvedValue(claimedEntry(entry({ operationType: 'delete' })));
    await processSyncOutbox('u1');
    expect(mocks.vehicleDelete).toHaveBeenCalled();
    expect(mocks.vehicle).not.toHaveBeenCalled();
  });

  test('dispatches every supported non-Vehicle entity to its adapter', async () => {
    const cases = [
      ['maintenanceRecord', mocks.maintenance],
      ['reminderType', mocks.reminderType],
      ['inspectionChecklistState', mocks.inspection],
      ['inspectionLog', mocks.inspection],
      ['vehicleDocument', mocks.vehicleDocument],
    ] as const;
    for (const [entityType, adapter] of cases) {
      vi.clearAllMocks();
      mocks.currentUser = { uid: 'u1' };
      const source = entry({ entityType });
      mocks.entries = [source];
      mocks.get.mockResolvedValue(claimedEntry(source));
      mocks.claim.mockResolvedValue({
        sequence: 1, operationId: 'op-1', userId: 'u1', claimToken: 'lease-1',
        claimedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 120000),
      });
      mocks.finish.mockResolvedValue(true);
      mocks.renew.mockResolvedValue(true);
      mocks.vehicle.mockResolvedValue({ status: 'acknowledged', revision: 1 });
      mocks.vehicleDelete.mockResolvedValue({ status: 'acknowledged' });
      mocks.maintenance.mockResolvedValue({ status: 'acknowledged', revision: 2 });
      mocks.reminderType.mockResolvedValue({ status: 'acknowledged' });
      mocks.inspection.mockResolvedValue({ status: 'acknowledged' });
      mocks.vehicleDocument.mockResolvedValue({ status: 'acknowledged', revision: 2 });
      await processSyncOutbox('u1');
      expect(adapter).toHaveBeenCalled();
    }
  });

  test('blocks permanent validation failures and retains the reason', async () => {
    const error = Object.assign(new Error('invalid payload'), { name: 'VehicleOutboxOperationError' });
    mocks.vehicle.mockRejectedValue(error);
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ blocked: 1, retried: 0 });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'blocked',
      updates: expect.objectContaining({
        lastError: 'invalid payload',
        blockedReason: 'invalid payload',
      }),
    }));
  });

  test('blocks a Maintenance Record revision conflict without retrying it blindly', async () => {
    const source = entry({ entityType: 'maintenanceRecord', localId: 'record-1' });
    mocks.entries = [source];
    mocks.get.mockResolvedValue(claimedEntry(source));
    mocks.maintenance.mockRejectedValue(Object.assign(
      new Error('Maintenance Record revision conflict: expected 2, found 3.'),
      { kind: 'conflict' },
    ));

    await expect(processAccountSyncOutbox('u1')).resolves.toMatchObject({
      claimed: 1, blocked: 1, retried: 0, completed: 0,
    });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'blocked',
      updates: expect.objectContaining({
        blockedReason: expect.stringContaining('revision conflict'),
      }),
    }));
  });

  test('retries transient delivery failures with a bounded retry timestamp', async () => {
    mocks.vehicle.mockRejectedValue(Object.assign(new Error('transient transaction aborted'), { kind: 'retryable' }));
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ retried: 1, blocked: 0 });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending',
      updates: expect.objectContaining({ nextAttemptAt: expect.any(Date) }),
    }));
  });

  test('leaves ambiguous remote outcomes inFlight until lease expiry', async () => {
    mocks.vehicle.mockRejectedValue(Object.assign(new Error('connection lost after send'), { code: 'unavailable' }));
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ ambiguous: 1, retried: 0, blocked: 0 });
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  test('keeps a remotely committed operation inFlight when local acknowledgement persistence fails', async () => {
    mocks.vehicle.mockResolvedValue({ status: 'acknowledged', revision: 1 });
    mocks.finish.mockRejectedValueOnce(new Error('IndexedDB acknowledgement transaction aborted'));

    await expect(processSyncOutbox('u1')).resolves.toMatchObject({
      claimed: 1,
      completed: 0,
      ambiguous: 1,
      retried: 0,
      blocked: 0,
    });

    // The failed local ACK must not be reclassified as a permanent delivery
    // error or followed by a second attempt to mark the row blocked.
    expect(mocks.finish).toHaveBeenCalledTimes(1);
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'acknowledged',
      sequence: 1,
      claimToken: 'lease-1',
    }));
  });

  test('blocks unknown programming errors rather than retrying indefinitely', async () => {
    mocks.vehicle.mockRejectedValue(new TypeError('invalid adapter result'));
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ blocked: 1, retried: 0 });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked' }));
  });

  test('does not mutate pending rows while another tab owns an active account lease', async () => {
    mocks.entries = [entry({
      status: 'inFlight',
      claimToken: 'other-tab',
      leaseExpiresAt: new Date(Date.now() + 60_000),
    }), entry({ sequence: 2, localId: '2' })];
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ skipped: 1, considered: 0 });
    expect(mocks.blockPending).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  test('stops the batch after account ownership changes with multiple candidates', async () => {
    mocks.entries = [entry({ sequence: 1 }), entry({ sequence: 2, localId: '2' })];
    mocks.vehicle.mockImplementation(async () => {
      mocks.currentUser = { uid: 'u2' };
      return { status: 'acknowledged', revision: 1 };
    });
    await expect(processSyncOutbox('u1', 5)).resolves.toMatchObject({ considered: 1, stale: 1 });
    expect(mocks.claim).toHaveBeenCalledTimes(1);
  });

  test('does not claim another candidate after lease renewal becomes uncertain', async () => {
    mocks.entries = [entry({ sequence: 1 }), entry({ sequence: 2, localId: '2' })];
    mocks.renew.mockResolvedValue(false);
    vi.useFakeTimers();
    try {
      mocks.vehicle.mockImplementation(() => new Promise((resolve) => {
        setTimeout(() => resolve({ status: 'acknowledged', revision: 1 }), 50_000);
      }));
      const promise = processSyncOutbox('u1', 5);
      await vi.advanceTimersByTimeAsync(50_000);
      await expect(promise).resolves.toMatchObject({ considered: 1, stale: 1 });
      expect(mocks.claim).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not acknowledge when a new session signs into the same UID during delivery', async () => {
    let resolveDelivery!: (value: { status: string; revision: number }) => void;
    mocks.vehicle.mockImplementation(() => new Promise((resolve) => {
      resolveDelivery = resolve;
    }));

    const promise = processSyncOutbox('u1');
    await vi.waitFor(() => expect(mocks.vehicle).toHaveBeenCalledTimes(1));

    // Simulate AuthContext receiving sign-out/sign-in for the same account.
    mocks.currentUser = { uid: 'u1' };
    advanceAuthSessionGeneration();
    resolveDelivery({ status: 'acknowledged', revision: 1 });

    await expect(promise).resolves.toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  test('does not acknowledge when the authenticated account changes during delivery', async () => {
    mocks.vehicle.mockImplementation(async () => {
      mocks.currentUser = { uid: 'u2' };
      return { status: 'acknowledged', revision: 1 };
    });
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  test('stops renewing the old account lease after an account switch during delivery', async () => {
    vi.useFakeTimers();
    try {
      mocks.vehicle.mockImplementation(async () => {
        mocks.currentUser = { uid: 'u2' };
        await new Promise((resolve) => setTimeout(resolve, 100000));
        return { status: 'acknowledged', revision: 1 };
      });

      const promise = processSyncOutbox('u1');
      await vi.advanceTimersByTimeAsync(100000);
      await promise;

      expect(mocks.renew).not.toHaveBeenCalled();
      expect(mocks.finish).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not acknowledge when the fencing lease can no longer be renewed', async () => {
    mocks.renew.mockResolvedValue(false);
    vi.useFakeTimers();
    mocks.vehicle.mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => resolve({ status: 'acknowledged', revision: 1 }), 50000);
    }));
    const promise = processSyncOutbox('u1');
    await vi.advanceTimersByTimeAsync(50000);
    await promise;
    vi.useRealTimers();
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  test('uses a fresh lease timestamp for each item in a long-running batch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T00:00:00.000Z'));
    try {
      mocks.entries = [entry({ sequence: 1 }), entry({ sequence: 2 })];
      mocks.get.mockImplementation(async () => claimedEntry());
      const claimTimes: Date[] = [];
      mocks.claim.mockImplementation(async (options: { sequence: number; claimToken: string }) => {
        const claimedAt = new Date();
        claimTimes.push(claimedAt);
        return {
          sequence: options.sequence,
          operationId: `op-${options.sequence}`,
          userId: 'u1',
          claimToken: 'lease-1',
          claimedAt,
          leaseExpiresAt: new Date(claimedAt.getTime() + 120000),
        };
      });
      mocks.vehicle
        .mockImplementationOnce(() => new Promise((resolve) => {
          setTimeout(() => resolve({ status: 'acknowledged', revision: 1 }), 130000);
        }))
        .mockResolvedValue({ status: 'acknowledged', revision: 2 });

      const promise = processSyncOutbox('u1', 2);
      await vi.advanceTimersByTimeAsync(130000);
      await promise;

      expect(mocks.claim).toHaveBeenCalledTimes(2);
      expect(mocks.claim.mock.calls[0][0].now).toBeUndefined();
      expect(mocks.claim.mock.calls[1][0].now).toBeUndefined();
      expect(claimTimes[1].getTime()).toBeGreaterThan(claimTimes[0].getTime());
    } finally {
      vi.useRealTimers();
    }
  });

  test('blocks permanent Firestore authorization failures instead of retrying forever', async () => {
    mocks.vehicle.mockRejectedValue(Object.assign(new Error('permission denied'), {
      code: 'permission-denied',
    }));
    await expect(processSyncOutbox('u1')).resolves.toMatchObject({ blocked: 1, retried: 0 });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'blocked',
      updates: expect.objectContaining({ blockedReason: 'permission denied' }),
    }));
  });

  test('blocks unsupported outbox operations instead of retrying them forever', async () => {
    const source = entry({ entityType: 'unknown-entity' });
    mocks.entries = [source];
    mocks.get.mockResolvedValue(claimedEntry(source));

    await expect(processSyncOutbox('u1')).resolves.toMatchObject({
      claimed: 1,
      blocked: 1,
      retried: 0,
      completed: 0,
    });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: 'blocked',
      updates: expect.objectContaining({
        blockedReason: expect.stringContaining('Unsupported outbox operation'),
      }),
    }));
  });

  test('rejects an unbounded batch size', async () => {
    await expect(processSyncOutbox('u1', 51)).rejects.toThrow('between 1 and 50');
  });
});
