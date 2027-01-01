import { afterEach, describe, expect, test } from 'vitest';
import {
  fuelRecordsTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import { reconcileFuelRecordSnapshots } from './fuelRecordSnapshotReconciliation';

const userId = 'fuel-owner';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const date = new Date('2026-01-02T00:00:00.000Z');

async function seedVehicle() {
  const localId = await vehiclesTable.add({
    userId,
    nickname: 'Fuel test car',
    createdAt,
    updatedAt: createdAt,
  });
  await syncIdentityMapTable.add({
    userId,
    entityType: 'vehicle',
    localId: String(localId),
    remoteId: 'fuel-vehicle-remote',
    createdAt,
    updatedAt: createdAt,
  });
  return localId;
}

function snapshot(overrides: Record<string, unknown> = {}, id = 'fuel-remote-id') {
  return {
    id,
    data: {
      userId,
      vehicleId: 'fuel-vehicle-remote',
      date,
      odometer: 10000,
      liters: 35,
      totalCost: 60,
      fullTank: true,
      createdAt,
      revision: 1,
      isDeleted: false,
      ...overrides,
    },
  };
}

afterEach(async () => {
  await Promise.all([
    fuelRecordsTable.clear(),
    syncIdentityMapTable.clear(),
    syncOutboxTable.clear(),
    vehiclesTable.clear(),
  ]);
});

describe('Fuel Record snapshot reconciliation', () => {
  test('materializes cloud Fuel rows through the local Vehicle identity', async () => {
    const vehicleId = await seedVehicle();

    const result = await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    const row = await fuelRecordsTable.get('fuel-remote-id');
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'fuelRecord', 'fuel-remote-id'])
      .first();

    expect(result.inserted).toBe(1);
    expect(row).toMatchObject({
      id: 'fuel-remote-id',
      userId,
      vehicleId: String(vehicleId),
      odometer: 10000,
      liters: 35,
    });
    expect(identity?.remoteRevision).toBe(1);
  });

  test('does not overwrite pending local Fuel mutations', async () => {
    const vehicleId = await seedVehicle();
    await fuelRecordsTable.add({
      id: 'fuel-local-id',
      userId,
      vehicleId: String(vehicleId),
      date,
      odometer: 11000,
      liters: 40,
      fullTank: true,
      createdAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'fuelRecord', localId: 'fuel-local-id',
      remoteId: 'fuel-remote-id', createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'fuel-pending-delete',
      userId,
      entityType: 'fuelRecord',
      localId: 'fuel-local-id',
      remoteId: 'fuel-remote-id',
      operationType: 'delete',
      payload: { vehicleId: 'fuel-vehicle-remote' },
      createdAt,
      status: 'pending',
      attemptCount: 0,
    });

    const result = await reconcileFuelRecordSnapshots(userId, [
      snapshot({ odometer: 12000 }),
    ]);

    expect(result.skippedPending).toBe(1);
    expect((await fuelRecordsTable.get('fuel-local-id'))?.odometer).toBe(11000);
  });

  test('applies tombstones and prevents stale active snapshots from resurrecting rows', async () => {
    await seedVehicle();
    await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    const deleted = await reconcileFuelRecordSnapshots(userId, [
      snapshot({ revision: 2, isDeleted: true }),
    ]);
    const stale = await reconcileFuelRecordSnapshots(userId, [snapshot()]);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'fuelRecord', 'fuel-remote-id'])
      .first();
    expect(deleted.deleted).toBe(1);
    expect(stale.skippedStale).toBe(1);
    expect(await fuelRecordsTable.get('fuel-remote-id')).toBeUndefined();
    expect(identity?.remoteDeleted).toBe(true);
    expect(identity?.remoteDeletedSource).toBe('remote-tombstone');
    expect(identity?.remoteRevision).toBe(2);
  });

  test('repairs an absence-derived tombstone when another tab confirms the active document', async () => {
    await seedVehicle();
    await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    const absent = await reconcileFuelRecordSnapshots(userId, []);

    const tombstone = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'fuelRecord', 'fuel-remote-id'])
      .first();
    expect(absent.deleted).toBe(1);
    expect(tombstone).toMatchObject({
      remoteDeleted: true,
      remoteDeletedSource: 'snapshot-absence',
      remoteRevision: 1,
    });
    expect(await fuelRecordsTable.get('fuel-remote-id')).toBeUndefined();

    const repaired = await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    const active = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'fuelRecord', 'fuel-remote-id'])
      .first();
    expect(repaired.skippedStale).toBe(0);
    expect(repaired.inserted).toBe(1);
    expect(await fuelRecordsTable.get('fuel-remote-id')).toBeDefined();
    expect(active?.remoteDeleted).toBe(false);
    expect(active?.remoteDeletedSource).toBeUndefined();
  });

  test('does not overwrite unrelated local rows on remote ID collision', async () => {
    const vehicleId = await seedVehicle();
    await fuelRecordsTable.add({
      id: 'fuel-remote-id',
      userId,
      vehicleId: String(vehicleId),
      date,
      odometer: 20000,
      liters: 10,
      fullTank: false,
      createdAt,
    });

    const result = await reconcileFuelRecordSnapshots(userId, [snapshot()]);

    expect(result.skippedInvalid).toBe(1);
    expect((await fuelRecordsTable.get('fuel-remote-id'))?.odometer).toBe(20000);
  });
  test('rejects malformed account snapshots and duplicate IDs without materializing rows', async () => {
    await seedVehicle();
    const invalid = [
      snapshot({ userId: 'another-account' }, 'bad-owner'),
      snapshot({ vehicleId: '' }, 'bad-vehicle'),
      snapshot({ date: new Date(Number.NaN) }, 'bad-date'),
      snapshot({ createdAt: new Date(Number.NaN) }, 'bad-created'),
      snapshot({ odometer: 1.5 }, 'bad-odometer'),
      snapshot({ liters: 0 }, 'bad-liters'),
      snapshot({ fullTank: 'yes' }, 'bad-full-tank'),
      snapshot({ totalCost: -1 }, 'bad-cost'),
      snapshot({ notes: 5 }, 'bad-notes'),
      snapshot({ isDeleted: 'yes' }, 'bad-delete-marker'),
      snapshot({ revision: -1 }, 'bad-revision'),
    ];
    const result = await reconcileFuelRecordSnapshots(userId, invalid);
    expect(result.skippedInvalid).toBe(invalid.length);
    expect(await fuelRecordsTable.toArray()).toHaveLength(0);
    await expect(reconcileFuelRecordSnapshots(' ', [])).rejects.toThrow();
    await expect(reconcileFuelRecordSnapshots(userId, [], new Date(Number.NaN))).rejects.toThrow();
  });

  test('skips unmapped, invalid and deleting Vehicle parents and duplicate remote IDs', async () => {
    const vehicleId = await seedVehicle();
    const unmapped = await reconcileFuelRecordSnapshots(userId, [
      snapshot({ vehicleId: 'unknown-vehicle' }, 'unmapped-fuel'),
    ]);
    expect(unmapped.skippedUnmapped).toBe(1);

    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: 'not-numeric', remoteId: 'invalid-local-vehicle',
      createdAt, updatedAt: createdAt,
    });
    const invalidParent = await reconcileFuelRecordSnapshots(userId, [
      snapshot({ vehicleId: 'invalid-local-vehicle' }, 'invalid-parent-fuel'),
    ]);
    expect(invalidParent.skippedInvalid).toBe(1);

    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', 'fuel-vehicle-remote'])
      .modify({ remoteDeleted: true });
    const tombstonedParent = await reconcileFuelRecordSnapshots(userId, [
      snapshot({}, 'tombstoned-parent-fuel'),
    ]);
    expect(tombstonedParent.skippedUnmapped).toBe(1);
    expect(await fuelRecordsTable.get('tombstoned-parent-fuel')).toBeUndefined();

    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', 'fuel-vehicle-remote'])
      .modify({ remoteDeleted: false });
    await vehiclesTable.update(vehicleId, { lifecycle: 'deleting' });
    const deletingParent = await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    expect(deletingParent.skippedUnmapped).toBe(1);

    await vehiclesTable.update(vehicleId, { lifecycle: 'active' });
    const duplicate = snapshot({}, 'duplicate-fuel');
    const duplicateResult = await reconcileFuelRecordSnapshots(userId, [duplicate, duplicate]);
    expect(duplicateResult.skippedInvalid).toBe(2);
    expect(await fuelRecordsTable.get('duplicate-fuel')).toBeUndefined();
  });

  test('supports Firestore Timestamp, string and numeric date representations and exact legacy matches', async () => {
    const vehicleId = await seedVehicle();
    const timestampLike = { toDate: () => createdAt };
    const mixed = await reconcileFuelRecordSnapshots(userId, [
      snapshot({ date: date.toISOString(), createdAt: timestampLike }, 'timestamp-fuel'),
      snapshot({ date: date.getTime(), createdAt: createdAt.getTime() }, 'numeric-fuel'),
    ]);
    expect(mixed.inserted).toBe(2);

    await fuelRecordsTable.add({
      id: 'exact-legacy-fuel',
      userId,
      vehicleId: String(vehicleId),
      date,
      odometer: 10000,
      liters: 35,
      totalCost: 60,
      fullTank: true,
      createdAt,
    });
    const adopted = await reconcileFuelRecordSnapshots(userId, [
      snapshot({}, 'exact-legacy-fuel'),
    ]);
    expect(adopted.updated).toBe(1);
    expect((await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'fuelRecord', 'exact-legacy-fuel'])
      .first())?.localId).toBe('exact-legacy-fuel');
  });

  test('rejects stale revisions and local identity collisions', async () => {
    await seedVehicle();
    await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    const stale = await reconcileFuelRecordSnapshots(userId, [snapshot({ revision: 0 })]);
    expect(stale.skippedStale).toBe(1);

    await syncIdentityMapTable.add({
      userId, entityType: 'fuelRecord', localId: 'collision-fuel', remoteId: 'another-remote-id',
      remoteRevision: 1, createdAt, updatedAt: createdAt,
    });
    const collision = await reconcileFuelRecordSnapshots(userId, [snapshot({}, 'collision-fuel')]);
    expect(collision.skippedInvalid).toBe(1);
    expect(await fuelRecordsTable.get('collision-fuel')).toBeUndefined();
  });

  test('allows snapshots past superseded Fuel Record intents', async () => {
    const vehicleId = await seedVehicle();
    await fuelRecordsTable.add({
      id: 'fuel-local-id', userId, vehicleId: String(vehicleId), date,
      odometer: 11000, liters: 40, fullTank: true, createdAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'fuelRecord', localId: 'fuel-local-id',
      remoteId: 'fuel-remote-id', remoteRevision: 1, createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'fuel-superseded-update', userId, entityType: 'fuelRecord',
      localId: 'fuel-local-id', remoteId: 'fuel-remote-id', operationType: 'update',
      payload: { odometer: 11000 }, createdAt, status: 'superseded', attemptCount: 0,
    });

    const result = await reconcileFuelRecordSnapshots(userId, [
      snapshot({ odometer: 12000, revision: 2 }),
    ]);
    expect(result.skippedPending).toBe(0);
    expect(result.updated).toBe(1);
    expect((await fuelRecordsTable.get('fuel-local-id'))?.odometer).toBe(12000);
  });
});
