import { afterEach, describe, expect, it } from 'vitest';
import { syncOutboxTable, type SyncOutboxEntry } from './localDb';
import { advanceAuthSessionGeneration, getAuthSessionGeneration } from './authSession';
import { supersedeBlockedVehicleOperation } from './vehicleConflictResolution';

const now = new Date('2026-12-30T12:00:00.000Z');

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
    attemptCount: 1,
    blockedReason: 'Vehicle revision conflict: expected 4, found 5.',
    ...overrides,
  };
}

afterEach(async () => {
  await syncOutboxTable.clear();
});

describe('supersedeBlockedVehicleOperation', () => {
  it('atomically supersedes a blocked Vehicle operation without changing its immutable intent', async () => {
    const original = entry();
    const sequence = await syncOutboxTable.add(original);
    const generation = getAuthSessionGeneration();

    const result = await supersedeBlockedVehicleOperation({
      userId: 'account-a',
      operationId: original.operationId,
      expectedSessionGeneration: generation,
      now,
    });

    expect(result.status).toBe('superseded');
    const stored = await syncOutboxTable.get(sequence);
    expect(stored).toMatchObject({
      operationId: original.operationId,
      userId: original.userId,
      entityType: 'vehicle',
      localId: original.localId,
      remoteId: original.remoteId,
      operationType: original.operationType,
      payload: original.payload,
      baseRevision: original.baseRevision,
      dependsOnOperationIds: original.dependsOnOperationIds,
      attemptCount: original.attemptCount,
      blockedReason: original.blockedReason,
      status: 'superseded',
    });
    expect(stored?.claimToken).toBeUndefined();
    expect(stored?.claimedAt).toBeUndefined();
    expect(stored?.leaseExpiresAt).toBeUndefined();
    expect(stored?.nextAttemptAt).toBeUndefined();
  });

  it('is idempotent when the same blocked operation is resolved twice', async () => {
    const original = entry();
    await syncOutboxTable.add(original);
    const expectedSessionGeneration = getAuthSessionGeneration();

    const first = await supersedeBlockedVehicleOperation({
      userId: 'account-a',
      operationId: original.operationId,
      expectedSessionGeneration,
      now,
    });
    const second = await supersedeBlockedVehicleOperation({
      userId: 'account-a',
      operationId: original.operationId,
      expectedSessionGeneration,
      now,
    });

    expect(first.status).toBe('superseded');
    expect(second.status).toBe('already-superseded');
    expect(await syncOutboxTable.toArray()).toHaveLength(1);
  });

  it('refuses to supersede while any transitive dependent operation is unresolved', async () => {
    await Promise.all([
      syncOutboxTable.add(entry()),
      syncOutboxTable.add(entry({
        operationId: 'dependent-op',
        status: 'superseded',
        dependsOnOperationIds: ['vehicle-conflict-op'],
      })),
      syncOutboxTable.add(entry({
        operationId: 'grandchild-op',
        status: 'pending',
        dependsOnOperationIds: ['dependent-op'],
      })),
    ]);
    const before = await syncOutboxTable.toArray();

    await expect(supersedeBlockedVehicleOperation({
      userId: 'account-a',
      operationId: 'vehicle-conflict-op',
      expectedSessionGeneration: getAuthSessionGeneration(),
      now,
    })).rejects.toThrow(/dependent work remains unresolved/);

    expect(await syncOutboxTable.toArray()).toEqual(before);
  });

  it('rejects cross-account, non-Vehicle, and non-blocked operations', async () => {
    await Promise.all([
      syncOutboxTable.add(entry({ operationId: 'foreign-op', userId: 'account-b' })),
      syncOutboxTable.add(entry({ operationId: 'other-entity-op', entityType: 'part' })),
      syncOutboxTable.add(entry({ operationId: 'pending-op', status: 'pending' })),
    ]);
    const generation = getAuthSessionGeneration();

    await expect(supersedeBlockedVehicleOperation({
      userId: 'account-a', operationId: 'foreign-op',
      expectedSessionGeneration: generation, now,
    })).rejects.toThrow(/another account/);
    await expect(supersedeBlockedVehicleOperation({
      userId: 'account-a', operationId: 'other-entity-op',
      expectedSessionGeneration: generation, now,
    })).rejects.toThrow(/Only Vehicle/);
    await expect(supersedeBlockedVehicleOperation({
      userId: 'account-a', operationId: 'pending-op',
      expectedSessionGeneration: generation, now,
    })).rejects.toThrow(/Only a blocked/);
  });

  it('fails closed when the authenticated session generation has changed', async () => {
    const original = entry();
    await syncOutboxTable.add(original);
    const staleGeneration = getAuthSessionGeneration();
    advanceAuthSessionGeneration();

    await expect(supersedeBlockedVehicleOperation({
      userId: 'account-a',
      operationId: original.operationId,
      expectedSessionGeneration: staleGeneration,
      now,
    })).rejects.toThrow(/fenced by an auth session change/);
    expect((await syncOutboxTable.toArray())[0].status).toBe('blocked');
  });
});
