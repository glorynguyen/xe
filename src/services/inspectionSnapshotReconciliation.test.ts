import { afterEach, describe, expect, test } from 'vitest';
import {
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import {
  materializeInspectionChecklistSnapshot,
  materializeInspectionLogsSnapshot,
} from './inspectionSnapshotReconciliation';

describe('Inspection snapshot reconciliation', () => {
  afterEach(async () => {
    await Promise.all([
      inspectionChecklistStatesTable.clear(),
      inspectionLogsTable.clear(),
      syncIdentityMapTable.clear(),
      syncOutboxTable.clear(),
      vehiclesTable.clear(),
    ]);
  });

  async function seedVehicleIdentity() {
    await vehiclesTable.add({
      id: 7,
      userId: 'user-1',
      nickname: 'Car',
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
    });
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'vehicle',
      localId: '7',
      remoteId: 'vehicle-cloud',
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
    });
  }

  const checklist = (overrides: Record<string, unknown> = {}) => ({
    userId: 'user-1',
    vehicleId: 'vehicle-cloud',
    checkedItems: { brakes: true },
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    isDeleted: false,
    ...overrides,
  });

  const log = (id = 'log-cloud', overrides: Record<string, unknown> = {}) => ({
    id,
    data: {
      userId: 'user-1',
      vehicleId: 'vehicle-cloud',
      vehicleName: 'Car',
      date: new Date('2026-01-01T00:00:00Z'),
      itemCount: 2,
      totalItems: 5,
      ...overrides,
    },
  });

  test('materializes checklist snapshots through the local Vehicle identity', async () => {
    await seedVehicleIdentity();
    const result = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud', checklist(),
    );
    expect(result.inserted).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toMatchObject({
      userId: 'user-1',
      vehicleId: '7',
      checkedItems: { brakes: true },
    });
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionChecklistState', '7'])
      .first();
    expect(identity?.remoteId).toBe('user-1_vehicle-cloud');
  });

  test('pending checklist intent wins and stale snapshots cannot resurrect a tombstone', async () => {
    await seedVehicleIdentity();
    await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud', checklist(),
    );
    await syncOutboxTable.add({
      sequence: 1,
      operationId: 'pending-checklist',
      userId: 'user-1',
      entityType: 'inspectionChecklistState',
      localId: '7',
      remoteId: 'user-1_vehicle-cloud',
      operationType: 'delete',
      payload: null,
      createdAt: new Date(),
      status: 'pending',
      attemptCount: 0,
    });
    const pending = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud',
      checklist({ checkedItems: { brakes: false }, updatedAt: new Date('2027-01-01') }),
    );
    expect(pending.skippedPending).toBe(1);
    expect((await inspectionChecklistStatesTable.where('vehicleId').equals('7').first())?.checkedItems).toEqual({ brakes: true });
    await syncOutboxTable.clear();
    const tombstone = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud',
      checklist({ isDeleted: true, checkedItems: {}, updatedAt: new Date('2026-02-01') }),
    );
    expect(tombstone.deleted).toBe(1);
    const stale = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud',
      checklist({ updatedAt: new Date('2026-01-15') }),
    );
    expect(stale.skippedStale).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();
  });

  test('rejects a checklist snapshot whose Vehicle parent does not match its local identity', async () => {
    await seedVehicleIdentity();
    const result = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'another-vehicle', checklist(),
    );
    expect(result.skippedInvalid).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();
  });

  test('materializes logs and translates their Vehicle references to local IDs', async () => {
    await seedVehicleIdentity();
    const result = await materializeInspectionLogsSnapshot('user-1', [log()]);
    expect(result.inserted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toMatchObject({
      userId: 'user-1',
      vehicleId: '7',
      vehicleName: 'Car',
    });
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionLog', 'log-cloud'])
      .first();
    expect(identity?.remoteId).toBe('log-cloud');
  });

  test('preserves pending log operations and only deletes rows absent from a valid full snapshot', async () => {
    await seedVehicleIdentity();
    await materializeInspectionLogsSnapshot('user-1', [log()]);
    await syncOutboxTable.add({
      sequence: 1,
      operationId: 'pending-log-delete',
      userId: 'user-1',
      entityType: 'inspectionLog',
      localId: 'log-cloud',
      remoteId: 'log-cloud',
      operationType: 'delete',
      payload: null,
      createdAt: new Date(),
      status: 'pending',
      attemptCount: 0,
    });
    const pending = await materializeInspectionLogsSnapshot('user-1', []);
    expect(pending.skippedPending).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeDefined();

    await syncOutboxTable.clear();
    const malformed = await materializeInspectionLogsSnapshot('user-1', [
      log('log-cloud', { itemCount: -1 }),
    ]);
    expect(malformed.skippedInvalid).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeDefined();

    const deleted = await materializeInspectionLogsSnapshot('user-1', []);
    expect(deleted.deleted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeUndefined();
    expect(await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionLog', 'log-cloud'])
      .first()).toBeUndefined();
  });

  test('does not resurrect a log protected by a durable local delete tombstone', async () => {
    await seedVehicleIdentity();
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'inspectionLog',
      localId: 'deleted-log',
      remoteId: 'deleted-log',
      remoteDeleted: true,
      createdAt: new Date('2026-01-02'),
      updatedAt: new Date('2026-01-02'),
    });
    const result = await materializeInspectionLogsSnapshot('user-1', [
      log('deleted-log'),
    ]);
    expect(result.skippedStale).toBe(1);
    expect(await inspectionLogsTable.get('deleted-log')).toBeUndefined();
  });

  test('rejects malformed, foreign, and unmapped checklist snapshots', async () => {
    const empty = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud', null,
    );
    expect(empty).toMatchObject({ inserted: 0, skippedInvalid: 0 });

    const foreign = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud',
      checklist({ userId: 'other' }),
    );
    expect(foreign.skippedInvalid).toBe(1);

    for (const invalid of [
      checklist({ updatedAt: 'not-a-date' }),
      checklist({ checkedItems: [] }),
      checklist({ checkedItems: { brakes: 'yes' } }),
      checklist({ isDeleted: 'true' }),
    ]) {
      const result = await materializeInspectionChecklistSnapshot(
        'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud', invalid,
      );
      expect(result.skippedInvalid).toBe(1);
    }

    await seedVehicleIdentity();
    const unmapped = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_unknown-vehicle', 'unknown-vehicle',
      checklist({ vehicleId: 'unknown-vehicle' }),
    );
    expect(unmapped.skippedUnmapped).toBe(1);
  });

  test('updates newer checklist snapshots and rejects conflicting identity or foreign local rows', async () => {
    await seedVehicleIdentity();
    await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud', checklist(),
    );
    const updated = await materializeInspectionChecklistSnapshot(
      'user-1', '7', 'user-1_vehicle-cloud', 'vehicle-cloud',
      checklist({ checkedItems: { brakes: false }, updatedAt: new Date('2026-02-01') }),
    );
    expect(updated.updated).toBe(1);
    expect((await inspectionChecklistStatesTable.where('vehicleId').equals('7').first())?.checkedItems)
      .toEqual({ brakes: false });

    await vehiclesTable.add({
      id: 8, userId: 'user-1', nickname: 'Second car',
      createdAt: new Date(), updatedAt: new Date(),
    });
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'vehicle',
      localId: '8',
      remoteId: 'vehicle-cloud-8',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'inspectionChecklistState',
      localId: '8',
      remoteId: 'conflicting-state-id',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const conflict = await materializeInspectionChecklistSnapshot(
      'user-1', '8', 'user-1_vehicle-cloud-8', 'vehicle-cloud-8',
      checklist({ vehicleId: 'vehicle-cloud-8' }),
    );
    expect(conflict.skippedInvalid).toBe(1);

    await vehiclesTable.add({
      id: 9, userId: 'user-1', nickname: 'Third car',
      createdAt: new Date(), updatedAt: new Date(),
    });
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'vehicle',
      localId: '9',
      remoteId: 'vehicle-cloud-9',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await inspectionChecklistStatesTable.add({
      vehicleId: '9',
      userId: 'other',
      checkedItems: { brakes: false },
      updatedAt: new Date(),
    });
    const foreignRow = await materializeInspectionChecklistSnapshot(
      'user-1', '9', 'user-1_vehicle-cloud-9', 'vehicle-cloud-9',
      checklist({ vehicleId: 'vehicle-cloud-9' }),
    );
    expect(foreignRow.skippedInvalid).toBe(1);
  });

  test('updates existing logs and rejects duplicate IDs, invalid dates, and conflicting mappings', async () => {
    await seedVehicleIdentity();
    const initial = log('log-update', {
      date: { toDate: () => new Date('2026-01-01T00:00:00Z') },
    });
    expect((await materializeInspectionLogsSnapshot('user-1', [initial])).inserted).toBe(1);
    const updated = await materializeInspectionLogsSnapshot('user-1', [
      log('log-update', { vehicleName: 'Updated car', itemCount: 3, totalItems: 6 }),
    ]);
    expect(updated.updated).toBe(1);
    expect((await inspectionLogsTable.get('log-update'))?.vehicleName).toBe('Updated car');

    const duplicate = await materializeInspectionLogsSnapshot('user-1', [
      log('duplicate-log'),
      log('duplicate-log'),
    ]);
    expect(duplicate.skippedInvalid).toBe(1);

    const invalidDate = await materializeInspectionLogsSnapshot('user-1', [
      log('invalid-date-log', { date: 'not-a-date' }),
    ]);
    expect(invalidDate.skippedInvalid).toBe(1);

    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'inspectionLog',
      localId: 'another-local-id',
      remoteId: 'conflict-log',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const conflict = await materializeInspectionLogsSnapshot('user-1', [
      log('conflict-log'),
    ]);
    expect(conflict.skippedInvalid).toBe(1);
  });

  test('skips foreign and unmapped log snapshots without materializing them', async () => {
    await seedVehicleIdentity();
    const result = await materializeInspectionLogsSnapshot('user-1', [
      log('foreign', { userId: 'other' }),
      log('unmapped', { vehicleId: 'unknown-vehicle' }),
    ]);
    expect(result.skippedInvalid).toBe(1);
    expect(result.skippedUnmapped).toBe(1);
    expect(await inspectionLogsTable.toArray()).toHaveLength(0);
  });
});
