import { afterEach, describe, expect, it } from 'vitest';
import { syncOutboxTable, type SyncOutboxEntry } from './localDb';
import { advanceAuthSessionGeneration, getAuthSessionGeneration } from './authSession';
import { rebaseBlockedVehicleOperation } from './vehicleConflictResolution';

const now = new Date('2026-12-31T01:00:00.000Z');

function entry(overrides: Partial<SyncOutboxEntry> = {}): SyncOutboxEntry {
  return {
    operationId: 'vehicle-conflict-op',
    userId: 'account-a',
    entityType: 'vehicle',
    localId: '17',
    remoteId: 'remote-vehicle-17',
    operationType: 'update',
    payload: { nickname: 'Device B intent', marker: { immutable: true } },
    baseRevision: 4,
    dependsOnOperationIds: [],
    createdAt: new Date('2026-12-30T11:00:00.000Z'),
    status: 'blocked',
    attemptCount: 2,
    blockedReason: 'Vehicle revision conflict: expected 4, found 5.',
    ...overrides,
  };
}

function rebase(overrides: Partial<Parameters<typeof rebaseBlockedVehicleOperation>[0]> = {}) {
  return rebaseBlockedVehicleOperation({
    userId: 'account-a',
    operationId: 'vehicle-conflict-op',
    newOperationId: 'vehicle-rebased-op',
    newPayload: { nickname: 'User confirmed after refresh' },
    newBaseRevision: 5,
    expectedSessionGeneration: getAuthSessionGeneration(),
    now,
    ...overrides,
  });
}

afterEach(async () => {
  await syncOutboxTable.clear();
});

describe('rebaseBlockedVehicleOperation', () => {
  it('atomically creates a fresh pending intent and supersedes the old immutable intent', async () => {
    const original = entry();
    const sequence = await syncOutboxTable.add(original);

    const result = await rebase();
    const storedOld = await syncOutboxTable.get(sequence);
    const storedNew = await syncOutboxTable.where('operationId').equals('vehicle-rebased-op').first();

    expect(result.status).toBe('rebased');
    expect(storedOld).toMatchObject({
      operationId: original.operationId,
      payload: original.payload,
      baseRevision: original.baseRevision,
      status: 'superseded',
      supersededByOperationId: 'vehicle-rebased-op',
    });
    expect(storedOld?.attemptCount).toBe(original.attemptCount);
    expect(storedOld?.blockedReason).toBe(original.blockedReason);
    expect(storedNew).toMatchObject({
      operationId: 'vehicle-rebased-op',
      userId: original.userId,
      entityType: 'vehicle',
      localId: original.localId,
      remoteId: original.remoteId,
      operationType: 'update',
      payload: { nickname: 'User confirmed after refresh' },
      baseRevision: 5,
      dependsOnOperationIds: [],
      status: 'pending',
      attemptCount: 0,
    });
    expect(storedNew?.operationId).not.toBe(original.operationId);
  });

  it('preserves acknowledged prerequisites and returns the same replacement on retry', async () => {
    await syncOutboxTable.add(entry({
      operationId: 'acknowledged-prerequisite',
      status: 'acknowledged',
      acknowledgedRevision: 4,
    }));
    await syncOutboxTable.add(entry({
      dependsOnOperationIds: ['acknowledged-prerequisite'],
    }));

    const first = await rebase();
    const second = await rebase();

    expect(first.status).toBe('rebased');
    expect(second.status).toBe('already-rebased');
    expect(second.operation.operationId).toBe('vehicle-rebased-op');
    expect(second.operation.dependsOnOperationIds).toEqual(['acknowledged-prerequisite']);
    expect((await syncOutboxTable.toArray()).filter((row) => row.operationId === 'vehicle-rebased-op')).toHaveLength(1);
    await expect(rebase({ newPayload: { nickname: 'Different intent with reused ID' } }))
      .rejects.toThrow(/already used with a different intent/);
    await expect(rebase({ newBaseRevision: 6 }))
      .rejects.toThrow(/already used with a different intent/);
  });

  it('rejects a stale or non-advancing base revision without changing either operation', async () => {
    const original = entry();
    await syncOutboxTable.add(original);

    await expect(rebase({ newBaseRevision: 4 })).rejects.toThrow(/must be newer/);
    await expect(rebase({ newBaseRevision: 3 })).rejects.toThrow(/must be newer/);
    expect(await syncOutboxTable.toArray()).toEqual([expect.objectContaining({
      operationId: original.operationId,
      status: 'blocked',
      payload: original.payload,
    })]);
  });

  it('requires every explicit prerequisite to be acknowledged', async () => {
    await syncOutboxTable.add(entry({
      dependsOnOperationIds: ['still-pending-prerequisite'],
    }));
    await syncOutboxTable.add(entry({
      operationId: 'still-pending-prerequisite',
      status: 'pending',
    }));
    const before = await syncOutboxTable.toArray();

    await expect(rebase()).rejects.toThrow(/dependency is acknowledged/);
    expect(await syncOutboxTable.toArray()).toEqual(before);
  });

  it('refuses to strand unresolved transitive descendants', async () => {
    await syncOutboxTable.add(entry());
    await syncOutboxTable.add(entry({
      operationId: 'superseded-child',
      status: 'superseded',
      dependsOnOperationIds: ['vehicle-conflict-op'],
    }));
    await syncOutboxTable.add(entry({
      operationId: 'pending-grandchild',
      status: 'pending',
      dependsOnOperationIds: ['superseded-child'],
    }));
    const before = await syncOutboxTable.toArray();

    await expect(rebase()).rejects.toThrow(/dependent work remains unresolved/);
    expect(await syncOutboxTable.toArray()).toEqual(before);
  });

  it('fails closed after an auth session change', async () => {
    const original = entry();
    await syncOutboxTable.add(original);
    const staleGeneration = getAuthSessionGeneration();
    advanceAuthSessionGeneration();

    await expect(rebase({ expectedSessionGeneration: staleGeneration })).rejects.toThrow(/fenced by an auth session change/);
    const rows = await syncOutboxTable.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ operationId: original.operationId, status: 'blocked' });
  });

  it('rejects a reused replacement ID and non-update Vehicle operations', async () => {
    await syncOutboxTable.add(entry());
    await syncOutboxTable.add(entry({ operationId: 'vehicle-rebased-op', status: 'pending' }));
    await expect(rebase()).rejects.toThrow(/New Vehicle rebase operation ID already exists/);

    await syncOutboxTable.clear();
    await syncOutboxTable.add(entry({ operationType: 'delete' }));
    await expect(rebase()).rejects.toThrow(/Only blocked Vehicle update operations/);
  });
});
