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
    expect(identity?.remoteRevision).toBe(2);
  });

  test('treats absence from a complete server snapshot as remote deletion', async () => {
    await seedVehicle();
    await reconcileFuelRecordSnapshots(userId, [snapshot()]);
    const result = await reconcileFuelRecordSnapshots(userId, []);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'fuelRecord', 'fuel-remote-id'])
      .first();
    expect(result.deleted).toBe(1);
    expect(identity?.remoteDeleted).toBe(true);
    expect(await fuelRecordsTable.get('fuel-remote-id')).toBeUndefined();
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
});
