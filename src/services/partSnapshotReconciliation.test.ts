import { afterEach, describe, expect, test } from 'vitest';
import {
  partsTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import { reconcilePartSnapshots } from './partSnapshotReconciliation';

const userId = 'parts-owner';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const updatedAt = new Date('2026-01-02T00:00:00.000Z');

async function seedVehicle() {
  const localId = await vehiclesTable.add({
    userId,
    nickname: 'Parts test car',
    createdAt,
    updatedAt,
  });
  await syncIdentityMapTable.add({
    userId,
    entityType: 'vehicle',
    localId: String(localId),
    remoteId: 'parts-vehicle-remote',
    createdAt,
    updatedAt,
  });
  return localId;
}

function snapshot(overrides: Record<string, unknown> = {}, id = 'part-remote-id') {
  return {
    id,
    data: {
      userId,
      vehicleId: 'parts-vehicle-remote',
      name: 'Air filter',
      partNumber: 'AF-01',
      quantity: 4,
      minQuantity: 1,
      cost: 20,
      createdAt,
      updatedAt,
      revision: 1,
      isDeleted: false,
      ...overrides,
    },
  };
}

afterEach(async () => {
  await Promise.all([
    partsTable.clear(),
    syncIdentityMapTable.clear(),
    syncOutboxTable.clear(),
    vehiclesTable.clear(),
  ]);
});

describe('Parts snapshot reconciliation', () => {
  test('materializes Vehicle-scoped cloud Parts with local parent identity', async () => {
    const vehicleId = await seedVehicle();
    const result = await reconcilePartSnapshots(userId, [snapshot()]);
    const row = await partsTable.get('part-remote-id');
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first();

    expect(result.inserted).toBe(1);
    expect(row).toMatchObject({
      id: 'part-remote-id',
      userId,
      vehicleId: String(vehicleId),
      name: 'Air filter',
      quantity: 4,
      syncRevision: 1,
    });
    expect(identity?.remoteRevision).toBe(1);
  });

  test('materializes account-wide Parts without a Vehicle parent', async () => {
    const data = snapshot({ vehicleId: undefined }, 'part-account-wide');
    delete (data.data as Record<string, unknown>).vehicleId;
    const result = await reconcilePartSnapshots(userId, [data]);
    expect(result.inserted).toBe(1);
    const accountWidePart = await partsTable.get('part-account-wide');
    expect(accountWidePart).toMatchObject({
      userId,
      name: 'Air filter',
      quantity: 4,
    });
    expect(accountWidePart?.vehicleId).toBeUndefined();
  });

  test('does not overwrite pending local quantity changes', async () => {
    const vehicleId = await seedVehicle();
    await partsTable.add({
      id: 'part-local-id',
      userId,
      vehicleId: String(vehicleId),
      name: 'Air filter',
      quantity: 6,
      syncRevision: 2,
      createdAt,
      updatedAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'part', localId: 'part-local-id',
      remoteId: 'part-remote-id', remoteRevision: 1, createdAt, updatedAt,
    });
    await syncOutboxTable.add({
      operationId: 'part-pending-update',
      userId,
      entityType: 'part',
      localId: 'part-local-id',
      remoteId: 'part-remote-id',
      operationType: 'update',
      payload: { quantity: 6 },
      baseRevision: 1,
      createdAt,
      status: 'pending',
      attemptCount: 0,
    });

    const result = await reconcilePartSnapshots(userId, [snapshot({ quantity: 4, revision: 1 })]);
    expect(result.skippedPending).toBe(1);
    expect((await partsTable.get('part-local-id'))?.quantity).toBe(6);
  });

  test('rejects stale revisions and applies tombstones without resurrection', async () => {
    await seedVehicle();
    await reconcilePartSnapshots(userId, [snapshot({ quantity: 7, revision: 3 })]);
    const stale = await reconcilePartSnapshots(userId, [snapshot({ quantity: 4, revision: 2 })]);
    const deleted = await reconcilePartSnapshots(userId, [
      snapshot({ revision: 4, isDeleted: true }),
    ]);
    const resurrect = await reconcilePartSnapshots(userId, [
      snapshot({ quantity: 9, revision: 3 }),
    ]);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first();
    expect(stale.skippedStale).toBe(1);
    expect(deleted.deleted).toBe(1);
    expect(resurrect.skippedStale).toBe(1);
    expect(await partsTable.get('part-remote-id')).toBeUndefined();
    expect(identity?.remoteDeleted).toBe(true);
    expect(identity?.remoteRevision).toBe(4);
  });

  test('treats absence from a complete server snapshot as remote deletion', async () => {
    await seedVehicle();
    await reconcilePartSnapshots(userId, [snapshot()]);
    const result = await reconcilePartSnapshots(userId, []);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first();
    expect(result.deleted).toBe(1);
    expect(identity?.remoteDeleted).toBe(true);
  });

  test('does not overwrite an unrelated local Part on remote ID collision', async () => {
    const vehicleId = await seedVehicle();
    await partsTable.add({
      id: 'part-remote-id',
      userId,
      vehicleId: String(vehicleId),
      name: 'Different local Part',
      quantity: 99,
      createdAt,
      updatedAt,
    });
    const result = await reconcilePartSnapshots(userId, [snapshot()]);
    expect(result.skippedInvalid).toBe(1);
    expect((await partsTable.get('part-remote-id'))?.quantity).toBe(99);
  });
});
