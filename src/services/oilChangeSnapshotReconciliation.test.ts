import { afterEach, describe, expect, test } from 'vitest';
import {
  oilChangesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import { reconcileOilChangeSnapshots } from './oilChangeSnapshotReconciliation';

const userId = 'oil-owner';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const date = new Date('2026-01-02T00:00:00.000Z');

async function seedVehicle() {
  const id = await vehiclesTable.add({
    userId, nickname: 'Oil history car', createdAt, updatedAt: createdAt,
  });
  await syncIdentityMapTable.add({
    userId, entityType: 'vehicle', localId: String(id),
    remoteId: 'oil-vehicle-remote', createdAt, updatedAt: createdAt,
  });
  return id;
}

function snapshot(overrides: Record<string, unknown> = {}, id = 'oil-remote-doc') {
  return {
    id,
    data: {
      userId,
      vehicleId: 'oil-vehicle-remote',
      date,
      odometer: 10000,
      notes: 'Oil change',
      createdAt,
      revision: 1,
      isDeleted: false,
      ...overrides,
    },
  };
}

afterEach(async () => {
  await Promise.all([
    oilChangesTable.clear(),
    syncIdentityMapTable.clear(),
    syncOutboxTable.clear(),
    vehiclesTable.clear(),
  ]);
});

describe('Legacy Oil Change snapshot reconciliation', () => {
  test('materializes cloud history with a numeric local primary key', async () => {
    const vehicleId = await seedVehicle();
    const result = await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const rows = await oilChangesTable.where('userId').equals(userId).toArray();
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();

    expect(result.inserted).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId, vehicleId, odometer: 10000, syncRevision: 1,
    });
    expect(typeof rows[0].id).toBe('number');
    expect(identity?.localId).toBe(String(rows[0].id));
    expect(identity?.remoteRevision).toBe(1);
  });

  test('adopts one exact legacy local row without duplicating history', async () => {
    const vehicleId = await seedVehicle();
    const localId = await oilChangesTable.add({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    const result = await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const rows = await oilChangesTable.where('userId').equals(userId).toArray();
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();

    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(1);
    expect(rows).toHaveLength(1);
    expect(identity?.localId).toBe(String(localId));
  });

  test('does not bind a second device cloud ID to an already-mapped numeric local row', async () => {
    const vehicleId = await seedVehicle();
    const localId = await oilChangesTable.add({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'oilChange', localId: String(localId),
      remoteId: 'oil-from-this-device', remoteRevision: 1,
      createdAt, updatedAt: createdAt,
    });

    const result = await reconcileOilChangeSnapshots(userId, [
      snapshot({}, 'oil-from-this-device'),
      snapshot({}, 'oil-from-another-device'),
    ]);
    const rows = await oilChangesTable.where('userId').equals(userId).toArray();
    const localIdentity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'oilChange', String(localId)])
      .first();
    const remoteIdentity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-from-another-device'])
      .first();

    expect(result.inserted).toBe(1);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === localId)?.odometer).toBe(10000);
    expect(localIdentity?.remoteId).toBe('oil-from-this-device');
    expect(remoteIdentity?.localId).not.toBe(String(localId));
    expect(remoteIdentity?.localId).toMatch(/^\d+$/);
    expect(Number(remoteIdentity?.localId)).toBeGreaterThan(0);
  });

  test('maps a cloud tombstone to one exact legacy row before deleting it', async () => {
    const vehicleId = await seedVehicle();
    const localId = await oilChangesTable.add({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    const result = await reconcileOilChangeSnapshots(userId, [
      snapshot({ revision: 2, isDeleted: true }),
    ]);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();

    expect(result.deleted).toBe(1);
    expect(await oilChangesTable.get(localId)).toBeUndefined();
    expect(identity?.localId).toBe(String(localId));
    expect(identity?.remoteDeleted).toBe(true);
  });

  test('does not overwrite pending local legacy edits', async () => {
    const vehicleId = await seedVehicle();
    const localId = await oilChangesTable.add({
      userId, vehicleId, date, odometer: 11000, notes: 'Local update', createdAt,
      syncRevision: 2,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'oilChange', localId: String(localId),
      remoteId: 'oil-remote-doc', remoteRevision: 1, createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'oil-pending-update', userId, entityType: 'oilChange',
      localId: String(localId), remoteId: 'oil-remote-doc',
      operationType: 'update', payload: { odometer: 11000 }, baseRevision: 1,
      createdAt, status: 'pending', attemptCount: 0,
    });

    const result = await reconcileOilChangeSnapshots(userId, [snapshot({ odometer: 10000 })]);
    expect(result.skippedPending).toBe(1);
    expect((await oilChangesTable.get(localId))?.odometer).toBe(11000);
  });

  test('applies revisioned tombstones and prevents stale resurrection', async () => {
    await seedVehicle();
    await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const deleted = await reconcileOilChangeSnapshots(userId, [
      snapshot({ revision: 2, isDeleted: true }),
    ]);
    const stale = await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();

    expect(deleted.deleted).toBe(1);
    expect(stale.skippedStale).toBe(1);
    expect(await oilChangesTable.where('userId').equals(userId).count()).toBe(0);
    expect(identity?.remoteDeleted).toBe(true);
    expect(identity?.remoteRevision).toBe(2);
  });

  test('treats absence from a complete server snapshot as remote deletion', async () => {
    await seedVehicle();
    await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const result = await reconcileOilChangeSnapshots(userId, []);
    expect(result.deleted).toBe(1);
    expect(await oilChangesTable.where('userId').equals(userId).count()).toBe(0);
  });

  test('does not adopt ambiguous duplicate legacy rows', async () => {
    const vehicleId = await seedVehicle();
    await oilChangesTable.add({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    await oilChangesTable.add({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    const result = await reconcileOilChangeSnapshots(userId, [snapshot()]);
    expect(result.skippedInvalid).toBe(1);
    expect(await oilChangesTable.where('userId').equals(userId).count()).toBe(2);
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first()).toBeUndefined();
  });
});
