import { afterEach, describe, expect, test } from 'vitest';
import {
  maintenanceRecordsTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import { materializeMaintenanceRecordSnapshot } from './maintenanceRecordSnapshotReconciliation';

describe('Maintenance Record snapshot reconciliation', () => {
  afterEach(async () => {
    await Promise.all([
      maintenanceRecordsTable.clear(), syncIdentityMapTable.clear(),
      syncOutboxTable.clear(), vehiclesTable.clear(),
    ]);
  });

  async function seedIdentities() {
    await vehiclesTable.add({
      id: 7, userId: 'user-1', nickname: 'Car',
      createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01'),
    });
    await Promise.all([
      syncIdentityMapTable.add({ userId: 'user-1', entityType: 'vehicle', localId: '7', remoteId: 'vehicle-cloud', createdAt: new Date(), updatedAt: new Date() }),
      syncIdentityMapTable.add({ userId: 'user-1', entityType: 'reminderType', localId: 'oil-change', remoteId: 'oil-change', createdAt: new Date(), updatedAt: new Date() }),
    ]);
  }

  const snapshot = (overrides: Record<string, unknown> = {}, id = 'record-cloud') => ({
    id,
    data: {
      userId: 'user-1', vehicleId: 'vehicle-cloud', reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), createdAt: new Date('2026-01-01'),
      odometer: 50000, revision: 1, isDeleted: false, receiptPhotos: [],
      ...overrides,
    },
  });

  test('materializes a cloud record with local Vehicle identity and durable remote identity', async () => {
    await seedIdentities();
    const result = await materializeMaintenanceRecordSnapshot('user-1', [snapshot()]);
    const rows = await maintenanceRecordsTable.toArray();
    expect(result.inserted).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'user-1', vehicleId: 7, reminderTypeId: 'oil-change', syncRevision: 1 });
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]').equals(['user-1', 'maintenanceRecord', 'record-cloud']).first();
    expect(identity?.localId).toBe(String(rows[0].id));
  });

  test('honors explicit remote photo deletion while preserving references only when the cloud field is absent', async () => {
    await seedIdentities();
    const localId = await maintenanceRecordsTable.add({
      userId: 'user-1', vehicleId: 7, reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), createdAt: new Date('2026-01-01'),
      odometer: 50000,
      receiptPhotos: [{ id: 'local-photo-1', size: 1234 }],
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'maintenanceRecord',
      localId: String(localId), remoteId: 'record-cloud',
      remoteRevision: 0, remoteDeleted: false,
      createdAt: new Date(), updatedAt: new Date(),
    });

    await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ receiptPhotos: [] })]);
    expect((await maintenanceRecordsTable.get(localId))?.receiptPhotos).toEqual([]);

    await maintenanceRecordsTable.update(localId, {
      receiptPhotos: [{ id: 'legacy-local-photo', size: 5678 }],
    });
    await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ revision: 2, receiptPhotos: undefined }),
    ]);
    expect((await maintenanceRecordsTable.get(localId))?.receiptPhotos)
      .toEqual([{ id: 'legacy-local-photo', size: 5678 }]);
  });

  test('does not overwrite a local record with pending outbox work', async () => {
    await seedIdentities();
    const [result] = await Promise.all([
      materializeMaintenanceRecordSnapshot('user-1', [snapshot({ odometer: 51000, revision: 2 })]),
    ]);
    const row = await maintenanceRecordsTable.toCollection().first();
    await syncOutboxTable.add({
      operationId: 'pending-update', userId: 'user-1', entityType: 'maintenanceRecord',
      localId: String(row!.id), remoteId: 'record-cloud', operationType: 'update',
      payload: { odometer: 52000 }, createdAt: new Date(), status: 'pending', attemptCount: 0,
      // The unit-test Dexie shim does not model ++sequence auto-increment keys.
      sequence: 1,
    });
    const next = await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ odometer: 53000, revision: 3 })]);
    expect(next.skippedPending).toBe(1);
    expect((await maintenanceRecordsTable.get(row!.id!))?.odometer).toBe(51000);
    expect(result.inserted).toBe(1);
  });

  test('ignores stale snapshots and hides cloud tombstones locally', async () => {
    await seedIdentities();
    await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ revision: 3 })]);
    const row = await maintenanceRecordsTable.toCollection().first();
    const stale = await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ revision: 2 })]);
    expect(stale.skippedStale).toBe(1);
    // Simulate identity mappings created before remoteRevision metadata existed.
    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'maintenanceRecord', 'record-cloud'])
      .modify({ remoteRevision: undefined });
    const staleTombstone = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ isDeleted: true, revision: 2 }),
    ]);
    expect(staleTombstone.skippedStale).toBe(1);
    expect(await maintenanceRecordsTable.get(row!.id!)).toBeDefined();
    await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ isDeleted: true, revision: 4 })]);
    expect(await maintenanceRecordsTable.get(row!.id!)).toBeUndefined();

    const identityLookup = syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'maintenanceRecord', 'record-cloud']);
    expect((await identityLookup.first())?.remoteDeletedSource).toBe('remote-tombstone');

    const lateStaleSnapshot = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ revision: 3, odometer: 51000 }),
    ]);
    expect(lateStaleSnapshot.skippedStale).toBe(1);
    const higherRevisionActiveSnapshot = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ revision: 5, odometer: 52000 }),
    ]);
    expect(higherRevisionActiveSnapshot.skippedStale).toBe(1);
    expect(await maintenanceRecordsTable.get(row!.id!)).toBeUndefined();

    // Older identity-map rows may have remoteDeleted without provenance. They
    // must fail closed too; a higher active revision cannot revive them.
    await identityLookup.modify({ remoteDeletedSource: undefined });
    const unknownProvenanceSnapshot = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ revision: 6, odometer: 53000 }),
    ]);
    expect(unknownProvenanceSnapshot.skippedStale).toBe(1);
    expect(await maintenanceRecordsTable.get(row!.id!)).toBeUndefined();
  });


  test('adopts only a unique exact match for an account-owned legacy row', async () => {
    await seedIdentities();
    const legacy = {
      userId: 'user-1', vehicleId: 7, reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), createdAt: new Date('2026-01-01'),
      odometer: 50000, receiptPhotos: [],
    };
    const localId = await maintenanceRecordsTable.add(legacy);
    const result = await materializeMaintenanceRecordSnapshot('user-1', [snapshot()]);
    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(1);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]').equals(['user-1', 'maintenanceRecord', 'record-cloud']).first();
    expect(identity?.localId).toBe(String(localId));
  });

  test('skips invalid snapshots without blocking valid records in the same batch', async () => {
    await seedIdentities();
    const result = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ date: 'not-a-date' }, 'bad-date'),
      snapshot({ odometer: Number.NaN }, 'bad-odometer'),
      snapshot({ userId: 'other' }, 'foreign-record'),
      snapshot({ warrantyUntilDate: 'not-a-date' }, 'bad-warranty'),
      snapshot({}, 'valid-record'),
    ]);
    expect(result.skippedInvalid).toBe(4);
    expect(result.inserted).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(1);
    expect((await maintenanceRecordsTable.toArray())[0].id).toBeDefined();
  });

  test('skips every occurrence of a duplicate remote ID', async () => {
    await seedIdentities();
    const result = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ odometer: 50000 }),
      snapshot({ odometer: 51000 }),
    ]);
    expect(result.skippedInvalid).toBe(2);
    expect(result.inserted).toBe(0);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(0);
  });


  test('requires durable identity for custom Reminder Types', async () => {
    await seedIdentities();
    const unmapped = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ reminderTypeId: 'custom-cloud-id' }),
    ]);
    expect(unmapped.skippedUnmapped).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(0);

    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'reminderType',
      localId: 'custom-local-id', remoteId: 'custom-cloud-id',
      createdAt: new Date(), updatedAt: new Date(),
    });
    const mapped = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ reminderTypeId: 'custom-cloud-id' }),
    ]);
    expect(mapped.inserted).toBe(1);
    expect((await maintenanceRecordsTable.toArray())[0].reminderTypeId).toBe('custom-local-id');
  });

  test('does not materialize a child snapshot after its Vehicle is tombstoned or removed', async () => {
    await seedIdentities();
    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'vehicle', 'vehicle-cloud'])
      .modify({ remoteDeleted: true });
    const tombstoned = await materializeMaintenanceRecordSnapshot('user-1', [snapshot()]);
    expect(tombstoned.skippedUnmapped).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(0);

    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'vehicle', 'vehicle-cloud'])
      .modify({ remoteDeleted: false });
    await vehiclesTable.update(7, { lifecycle: 'deleting' });
    const deleting = await materializeMaintenanceRecordSnapshot('user-1', [snapshot()]);
    expect(deleting.skippedUnmapped).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(0);

    await vehiclesTable.delete(7);
    const missingParent = await materializeMaintenanceRecordSnapshot('user-1', [snapshot()]);
    expect(missingParent.skippedUnmapped).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(0);
  });

  test('skips cross-account snapshots and unmapped parent snapshots', async () => {
    await seedIdentities();
    const foreign = await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ userId: 'other' })]);
    expect(foreign.skippedInvalid).toBe(1);
    const unmapped = await materializeMaintenanceRecordSnapshot('user-1', [snapshot({ vehicleId: 'unknown' })]);
    expect(unmapped.skippedUnmapped).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(0);
  });
  test('allows snapshots past superseded Maintenance Record intents', async () => {
    await seedIdentities();
    const localId = await maintenanceRecordsTable.add({
      userId: 'user-1', vehicleId: 7, reminderTypeId: 'oil-change',
      date: new Date('2026-01-01'), createdAt: new Date('2026-01-01'),
      odometer: 51000, receiptPhotos: [],
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'maintenanceRecord', localId: String(localId),
      remoteId: 'record-cloud', remoteRevision: 1, remoteDeleted: false,
      createdAt: new Date(), updatedAt: new Date(),
    });
    await syncOutboxTable.add({
      operationId: 'superseded-maintenance-update', userId: 'user-1',
      entityType: 'maintenanceRecord', localId: String(localId), remoteId: 'record-cloud',
      operationType: 'update', payload: { odometer: 51000 }, createdAt: new Date(),
      status: 'superseded', attemptCount: 0, sequence: 1,
    });

    const result = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ odometer: 52000, revision: 2 }),
    ]);
    expect(result.skippedPending).toBe(0);
    expect(result.updated).toBe(1);
    expect((await maintenanceRecordsTable.get(localId))?.odometer).toBe(52000);
  });


  test('does not let a superseded orphaned intent block a cloud snapshot', async () => {
    await seedIdentities();
    await syncOutboxTable.add({
      operationId: 'superseded-orphaned-maintenance-update', userId: 'user-1',
      entityType: 'maintenanceRecord', localId: 'legacy-local-record',
      remoteId: 'record-cloud', operationType: 'update',
      payload: { odometer: 51000 }, createdAt: new Date(),
      status: 'superseded', attemptCount: 0, sequence: 1,
    });

    const result = await materializeMaintenanceRecordSnapshot('user-1', [
      snapshot({ odometer: 52000, revision: 2 }),
    ]);

    expect(result.skippedPending).toBe(0);
    expect(result.inserted).toBe(1);
    expect(await maintenanceRecordsTable.toArray()).toHaveLength(1);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'maintenanceRecord', 'record-cloud'])
      .first();
    expect(identity?.localId).toBe(String((await maintenanceRecordsTable.toArray())[0].id));
  });

});
