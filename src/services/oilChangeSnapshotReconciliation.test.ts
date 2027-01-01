import { afterEach, describe, expect, test } from 'vitest';
import {
  oilChangesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import type { LocalOilChange } from './localDb';
import { reconcileOilChangeSnapshots } from './oilChangeSnapshotReconciliation';

const userId = 'oil-owner';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const date = new Date('2026-01-02T00:00:00.000Z');

async function addOilChange(row: Omit<LocalOilChange, 'id'>): Promise<number> {
  const key = await oilChangesTable.add(row);
  if (typeof key !== 'number' || !Number.isSafeInteger(key) || key <= 0) {
    throw new Error('Expected Dexie to generate a numeric legacy Oil Change ID.');
  }
  return key;
}

async function seedVehicle() {
  const id = await vehiclesTable.add({
    userId, nickname: 'Oil history car', createdAt, updatedAt: createdAt,
  });
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Expected Dexie to generate a numeric Vehicle ID.');
  }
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
    const localId = await addOilChange({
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
    const localId = await addOilChange({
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
    const localId = await addOilChange({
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
    const localId = await addOilChange({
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
    expect(identity?.remoteDeletedSource).toBe('remote-tombstone');
    expect(identity?.remoteRevision).toBe(2);
  });

  test('repairs an absence-derived tombstone when another tab confirms the active document', async () => {
    await seedVehicle();
    await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const absent = await reconcileOilChangeSnapshots(userId, []);
    const tombstone = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();
    expect(absent.deleted).toBe(1);
    expect(tombstone).toMatchObject({
      remoteDeleted: true,
      remoteDeletedSource: 'snapshot-absence',
      remoteRevision: 1,
    });
    expect(await oilChangesTable.where('userId').equals(userId).count()).toBe(0);

    const repaired = await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const active = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();
    expect(repaired.skippedStale).toBe(0);
    expect(repaired.inserted).toBe(1);
    expect(await oilChangesTable.where('userId').equals(userId).count()).toBe(1);
    expect(active?.remoteDeleted).toBe(false);
    expect(active?.remoteDeletedSource).toBeUndefined();
  });

  test('does not adopt ambiguous duplicate legacy rows', async () => {
    const vehicleId = await seedVehicle();
    await addOilChange({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    await addOilChange({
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
  test('rejects malformed snapshots, duplicate IDs and invalid reconciliation timestamps', async () => {
    await seedVehicle();
    const invalid = [
      snapshot({ userId: 'another-account' }, 'bad-owner'),
      snapshot({ vehicleId: '' }, 'bad-vehicle'),
      snapshot({ date: new Date(Number.NaN) }, 'bad-date'),
      snapshot({ createdAt: new Date(Number.NaN) }, 'bad-created'),
      snapshot({ odometer: 1.5 }, 'bad-odometer'),
      snapshot({ notes: 5 }, 'bad-notes'),
      snapshot({ isDeleted: 'yes' }, 'bad-delete-marker'),
      snapshot({ revision: -1 }, 'bad-revision'),
      { id: 'bad-data', data: [] as unknown as Record<string, unknown> },
    ];
    const result = await reconcileOilChangeSnapshots(userId, invalid);
    expect(result.skippedInvalid).toBe(invalid.length);
    expect(await oilChangesTable.toArray()).toHaveLength(0);
    const duplicate = snapshot({}, 'duplicate-oil');
    const duplicates = await reconcileOilChangeSnapshots(userId, [duplicate, duplicate]);
    expect(duplicates.skippedInvalid).toBe(2);
    await expect(reconcileOilChangeSnapshots(' ', [])).rejects.toThrow();
    await expect(reconcileOilChangeSnapshots(userId, [], new Date(Number.NaN))).rejects.toThrow();
  });

  test('handles missing and invalid Vehicle mappings, deleting parents and remote-only tombstones', async () => {
    const vehicleId = await seedVehicle();
    const unmapped = await reconcileOilChangeSnapshots(userId, [
      snapshot({ vehicleId: 'unknown-vehicle' }, 'unmapped-oil'),
    ]);
    expect(unmapped.skippedUnmapped).toBe(1);

    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: 'not-numeric', remoteId: 'invalid-local-vehicle',
      createdAt, updatedAt: createdAt,
    });
    const invalidLocal = await reconcileOilChangeSnapshots(userId, [
      snapshot({ vehicleId: 'invalid-local-vehicle' }, 'invalid-local-oil'),
    ]);
    expect(invalidLocal.skippedInvalid).toBe(1);

    const missingVehicleId = await vehiclesTable.add({
      userId, nickname: 'Missing local parent', createdAt, updatedAt: createdAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: String(missingVehicleId), remoteId: 'missing-local-vehicle',
      createdAt, updatedAt: createdAt,
    });
    await vehiclesTable.delete(missingVehicleId);
    const missingLocal = await reconcileOilChangeSnapshots(userId, [
      snapshot({ vehicleId: 'missing-local-vehicle' }, 'missing-local-oil'),
    ]);
    expect(missingLocal.skippedInvalid).toBe(1);

    await vehiclesTable.update(vehicleId, { lifecycle: 'deleting' });
    const deleting = await reconcileOilChangeSnapshots(userId, [snapshot({}, 'deleting-parent-oil')]);
    expect(deleting.skippedUnmapped).toBe(1);
    await vehiclesTable.update(vehicleId, { lifecycle: 'active' });

    const tombstone = await reconcileOilChangeSnapshots(userId, [
      snapshot({ isDeleted: true, revision: 2 }, 'remote-only-tombstone'),
    ]);
    const tombstoneIdentity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'remote-only-tombstone'])
      .first();
    expect(tombstone.deleted).toBe(0);
    expect(tombstoneIdentity?.localId).toBe('remote:remote-only-tombstone');
    expect(tombstoneIdentity?.remoteDeleted).toBe(true);
  });

  test('does not materialize Oil Change snapshots when the parent Vehicle identity is tombstoned', async () => {
    const vehicleId = await seedVehicle();
    const localId = await addOilChange({
      userId, vehicleId, date, odometer: 10000, notes: 'Oil change', createdAt,
    });
    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', 'oil-vehicle-remote'])
      .modify({ remoteDeleted: true });

    const result = await reconcileOilChangeSnapshots(userId, [snapshot()]);
    const childIdentity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'oilChange', 'oil-remote-doc'])
      .first();

    expect(result.skippedUnmapped).toBe(1);
    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(0);
    expect(await oilChangesTable.get(localId)).toMatchObject({
      userId, vehicleId, odometer: 10000, notes: 'Oil change',
    });
    expect(await oilChangesTable.where('userId').equals(userId).count()).toBe(1);
    expect(childIdentity).toBeUndefined();
  });

  test('supports Firestore Timestamp, string and numeric dates and skips nonnumeric identity mappings', async () => {
    await seedVehicle();
    const timestampLike = { toDate: () => createdAt };
    const dates = await reconcileOilChangeSnapshots(userId, [
      snapshot({ date: date.toISOString(), createdAt: timestampLike }, 'timestamp-oil'),
      snapshot({ date: date.getTime(), createdAt: createdAt.getTime() }, 'numeric-oil'),
    ]);
    expect(dates.inserted).toBe(2);

    await syncIdentityMapTable.add({
      userId, entityType: 'oilChange', localId: 'remote:old-tombstone',
      remoteId: 'non-numeric-oil-identity', remoteRevision: 1, remoteDeleted: false,
      createdAt, updatedAt: createdAt,
    });
    const invalidIdentity = await reconcileOilChangeSnapshots(userId, [
      snapshot({}, 'non-numeric-oil-identity'),
    ]);
    expect(invalidIdentity.skippedInvalid).toBe(1);
  });
  test('allows snapshots past superseded Oil Change intents', async () => {
    const vehicleId = await seedVehicle();
    const localId = await addOilChange({
      userId, vehicleId, date, odometer: 11000, notes: 'Local edit', createdAt,
      syncRevision: 1,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'oilChange', localId: String(localId),
      remoteId: 'oil-remote-doc', remoteRevision: 1, createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'oil-superseded-update', userId, entityType: 'oilChange',
      localId: String(localId), remoteId: 'oil-remote-doc', operationType: 'update',
      payload: { odometer: 11000 }, baseRevision: 1, createdAt,
      status: 'superseded', attemptCount: 0,
    });

    const result = await reconcileOilChangeSnapshots(userId, [
      snapshot({ odometer: 12000, revision: 2 }),
    ]);
    expect(result.skippedPending).toBe(0);
    expect(result.updated).toBe(1);
    expect((await oilChangesTable.get(localId))?.odometer).toBe(12000);
  });

});
