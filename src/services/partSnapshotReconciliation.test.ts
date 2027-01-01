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
    expect(identity?.remoteDeletedSource).toBe('remote-tombstone');
    expect(identity?.remoteRevision).toBe(4);
  });

  test('repairs an absence-derived tombstone when another tab confirms the active document', async () => {
    await seedVehicle();
    await reconcilePartSnapshots(userId, [snapshot()]);
    const absent = await reconcilePartSnapshots(userId, []);
    const tombstone = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first();
    expect(absent.deleted).toBe(1);
    expect(tombstone).toMatchObject({
      remoteDeleted: true,
      remoteDeletedSource: 'snapshot-absence',
      remoteRevision: 1,
    });
    expect(await partsTable.get('part-remote-id')).toBeUndefined();

    const repaired = await reconcilePartSnapshots(userId, [snapshot()]);
    const active = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first();
    expect(repaired.skippedStale).toBe(0);
    expect(repaired.inserted).toBe(1);
    expect(await partsTable.get('part-remote-id')).toBeDefined();
    expect(active?.remoteDeleted).toBe(false);
    expect(active?.remoteDeletedSource).toBeUndefined();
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


describe('Parts snapshot validation and dependency guards', () => {
  test('rejects malformed snapshot fields without aborting the rest of the complete batch', async () => {
    await seedVehicle();
    const invalidSnapshots = [
      snapshot({ name: '   ' }, 'empty-name'),
      snapshot({ quantity: Number.NaN }, 'nan-quantity'),
      snapshot({ quantity: -1 }, 'negative-quantity'),
      snapshot({ minQuantity: -1 }, 'negative-minimum'),
      snapshot({ cost: Number.POSITIVE_INFINITY }, 'infinite-cost'),
      snapshot({ partNumber: 42 }, 'invalid-part-number'),
      snapshot({ notes: false }, 'invalid-notes'),
      snapshot({ createdAt: 'bad-date' }, 'invalid-created-date'),
      snapshot({ purchaseDate: 'bad-date' }, 'invalid-purchase-date'),
      snapshot({ isDeleted: 'yes' }, 'invalid-delete-marker'),
      snapshot({ revision: -1 }, 'negative-revision'),
      snapshot({ vehicleId: 42 }, 'invalid-parent-reference'),
      { id: '', data: {} },
      { id: 'bad-data', data: [] as unknown as Record<string, unknown> },
      snapshot({ userId: 'another-account' }, 'foreign-owner'),
    ];
    const result = await reconcilePartSnapshots(userId, [
      ...invalidSnapshots,
      snapshot({}, 'valid-after-invalid'),
    ]);
    expect(result.skippedInvalid).toBe(invalidSnapshots.length);
    expect(result.inserted).toBe(1);
    expect(await partsTable.get('valid-after-invalid')).toBeDefined();
  });

  test('does not materialize a Part beneath a tombstoned Vehicle identity', async () => {
    const vehicleId = await seedVehicle();
    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', 'parts-vehicle-remote'])
      .modify({ remoteDeleted: true });

    const result = await reconcilePartSnapshots(userId, [snapshot()]);

    expect(result.skippedUnmapped).toBe(1);
    expect(await vehiclesTable.get(vehicleId)).toBeDefined();
    expect(await partsTable.get('part-remote-id')).toBeUndefined();
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first()).toBeUndefined();
  });

  test('does not materialize a child beneath a deleting Vehicle parent', async () => {
    const vehicleId = await seedVehicle();
    await vehiclesTable.update(vehicleId, { lifecycle: 'deleting' });
    const result = await reconcilePartSnapshots(userId, [snapshot()]);
    expect(result.skippedUnmapped).toBe(1);
    expect(await partsTable.get('part-remote-id')).toBeUndefined();
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'part-remote-id'])
      .first()).toBeUndefined();
  });

  test('does not delete a local Part when its identity has pending work and cloud omits it', async () => {
    const vehicleId = await seedVehicle();
    await partsTable.add({
      id: 'pending-part',
      userId,
      vehicleId: String(vehicleId),
      name: 'Pending local part',
      quantity: 8,
      createdAt,
      updatedAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'part', localId: 'pending-part',
      remoteId: 'pending-part-remote', remoteRevision: 1,
      createdAt, updatedAt,
    });
    await syncOutboxTable.add({
      operationId: 'pending-part-delete', userId, entityType: 'part',
      localId: 'pending-part', remoteId: 'pending-part-remote',
      operationType: 'delete', payload: {}, baseRevision: 1,
      createdAt, status: 'pending', attemptCount: 0,
    });

    const result = await reconcilePartSnapshots(userId, []);
    expect(result.skippedPending).toBe(1);
    expect(await partsTable.get('pending-part')).toBeDefined();
    expect((await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'part', 'pending-part-remote'])
      .first())?.remoteDeleted).not.toBe(true);
  });
  test('allows snapshots past superseded Part intents', async () => {
    const vehicleId = await seedVehicle();
    await partsTable.add({
      id: 'part-local-id', userId, vehicleId: String(vehicleId),
      name: 'Air filter', quantity: 6, syncRevision: 1, createdAt, updatedAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'part', localId: 'part-local-id',
      remoteId: 'part-remote-id', remoteRevision: 1, createdAt, updatedAt,
    });
    await syncOutboxTable.add({
      operationId: 'part-superseded-update', userId, entityType: 'part',
      localId: 'part-local-id', remoteId: 'part-remote-id', operationType: 'update',
      payload: { quantity: 6 }, baseRevision: 1, createdAt,
      status: 'superseded', attemptCount: 0,
    });

    const result = await reconcilePartSnapshots(userId, [
      snapshot({ quantity: 4, revision: 2 }),
    ]);
    expect(result.skippedPending).toBe(0);
    expect(result.updated).toBe(1);
    expect((await partsTable.get('part-local-id'))?.quantity).toBe(4);
  });

});
