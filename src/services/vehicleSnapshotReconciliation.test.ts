import { afterEach, describe, expect, test } from 'vitest';
import {
  reminderTypesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import { materializeVehicleSnapshot } from './vehicleSnapshotReconciliation';

describe('Vehicle snapshot reconciliation with legacy local rows', () => {
  afterEach(async () => {
    await Promise.all([
      reminderTypesTable.clear(),
      syncIdentityMapTable.clear(),
      syncOutboxTable.clear(),
      vehiclesTable.clear(),
    ]);
  });

  test('an unrelated unclaimed local Vehicle does not block other cloud Vehicles', async () => {
    await vehiclesTable.add({
      userId: 'user-1',
      nickname: 'Legacy local car',
      model: 'Honda City',
      year: 2018,
      createdAt: new Date('2020-01-01T00:00:00.000Z'),
      updatedAt: new Date('2020-01-01T00:00:00.000Z'),
    });

    const result = await materializeVehicleSnapshot('user-1', [{
      id: 'cloud-tesla',
      data: {
        userId: 'user-1',
        nickname: 'Cloud car',
        model: 'Tesla Model 3',
        year: 2024,
        revision: 1,
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
        updatedAt: new Date('2025-01-02T00:00:00.000Z'),
      },
    }]);

    const vehicles = await vehiclesTable.where('userId').equals('user-1').toArray();
    expect(result.inserted).toBe(1);
    expect(vehicles).toHaveLength(2);
    expect(vehicles.map((vehicle) => vehicle.nickname)).toEqual(
      expect.arrayContaining(['Legacy local car', 'Cloud car']),
    );
  });

  test('reconciles a legacy Vehicle when its cloud nickname changed before migration', async () => {
    const createdAt = new Date('2021-08-09T10:11:12.000Z');
    const localId = await vehiclesTable.add({
      userId: 'user-1',
      nickname: 'Old local nickname',
      model: 'Toyota Corolla',
      year: 2021,
      createdAt,
      updatedAt: createdAt,
    });

    const result = await materializeVehicleSnapshot('user-1', [{
      id: 'cloud-corolla',
      data: {
        userId: 'user-1',
        nickname: 'Renamed in cloud',
        model: 'Toyota Corolla',
        year: 2021,
        revision: 2,
        createdAt,
        updatedAt: new Date('2025-02-03T00:00:00.000Z'),
      },
    }]);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals(['user-1', 'vehicle', String(localId)])
      .first();
    const vehicles = await vehiclesTable.where('userId').equals('user-1').toArray();
    expect(result.updated).toBe(1);
    expect(result.inserted).toBe(0);
    expect(identity?.remoteId).toBe('cloud-corolla');
    expect(vehicles).toHaveLength(1);
    expect(vehicles[0].nickname).toBe('Renamed in cloud');
  });

  test('maps a unique exact legacy fingerprint without allocating a duplicate Vehicle', async () => {
    const createdAt = new Date('2022-03-04T05:06:07.000Z');
    const localId = await vehiclesTable.add({
      userId: 'user-1',
      nickname: 'My Civic',
      model: 'Honda Civic',
      year: 2022,
      createdAt,
      updatedAt: createdAt,
    });

    const result = await materializeVehicleSnapshot('user-1', [{
      id: 'cloud-civic',
      data: {
        userId: 'user-1',
        nickname: 'My Civic',
        model: 'Honda Civic',
        year: 2022,
        revision: 1,
        createdAt,
        updatedAt: new Date('2022-03-05T00:00:00.000Z'),
      },
    }]);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals(['user-1', 'vehicle', String(localId)])
      .first();
    const vehicles = await vehiclesTable.where('userId').equals('user-1').toArray();
    expect(result.updated).toBe(1);
    expect(result.inserted).toBe(0);
    expect(identity?.remoteId).toBe('cloud-civic');
    expect(vehicles).toHaveLength(1);
  });
});


describe('Vehicle snapshot reconciliation safety branches', () => {
  const userId = 'user-1';
  const createdAt = new Date('2024-04-05T06:07:08.000Z');
  const cloudSnapshot = (overrides: Record<string, unknown> = {}, id = 'cloud-vehicle') => ({
    id,
    data: {
      userId,
      nickname: 'Cloud vehicle',
      model: 'Toyota Camry',
      year: 2024,
      revision: 2,
      lifecycle: 'active',
      createdAt,
      updatedAt: new Date('2024-04-06T06:07:08.000Z'),
      ...overrides,
    },
  });

  afterEach(async () => {
    await Promise.all([reminderTypesTable.clear(), syncIdentityMapTable.clear(), syncOutboxTable.clear(), vehiclesTable.clear()]);
  });

  test('rejects invalid account, timestamp, duplicate IDs, foreign owners and unsupported lifecycle', async () => {
    await expect(materializeVehicleSnapshot(' ', [])).rejects.toThrow(/account ID/);
    await expect(materializeVehicleSnapshot(userId, [], new Date(Number.NaN))).rejects.toThrow(/valid timestamp/);
    await expect(materializeVehicleSnapshot(userId, [
      cloudSnapshot(), cloudSnapshot({}, 'cloud-vehicle'),
    ])).rejects.toThrow(/duplicate remote ID/);
    await expect(materializeVehicleSnapshot(userId, [
      cloudSnapshot({ userId: 'other' }),
    ])).rejects.toThrow(/not owned/);
    await expect(materializeVehicleSnapshot(userId, [
      cloudSnapshot({ lifecycle: 'archived' }),
    ])).rejects.toThrow(/unsupported lifecycle/);
  });

  test('ignores an unknown deleting tombstone and marks a mapped vehicle deleting', async () => {
    const ignored = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ lifecycle: 'deleting' }, 'unknown-deleting'),
    ]);
    expect(ignored.ignoredDeleting).toBe(1);

    const localId = await vehiclesTable.add({
      userId, nickname: 'Local', model: 'Toyota Camry', year: 2024,
      createdAt, updatedAt: createdAt, syncRevision: 1,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: String(localId), remoteId: 'mapped-deleting',
      createdAt, updatedAt: createdAt,
    });
    const applied = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ lifecycle: 'deleting', revision: 3 }, 'mapped-deleting'),
    ]);
    expect(applied.ignoredDeleting).toBe(1);
    expect((await vehiclesTable.get(localId))?.lifecycle).toBe('deleting');
    expect((await vehiclesTable.get(localId))?.syncRevision).toBe(3);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'vehicle', String(localId)])
      .first();
    expect(identity?.remoteRevision).toBe(3);
    expect(identity?.remoteDeleted).toBe(true);
  });

  test('does not recreate a deleted Vehicle from a stale active server snapshot', async () => {
    const localId = 42;
    await syncIdentityMapTable.add({
      userId,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId: 'deleted-cloud-vehicle',
      remoteRevision: 3,
      remoteDeleted: true,
      createdAt,
      updatedAt: createdAt,
    });

    const result = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ revision: 2, lifecycle: 'active' }, 'deleted-cloud-vehicle'),
    ]);

    expect(result.skippedStale).toBe(1);
    expect(await vehiclesTable.get(localId)).toBeUndefined();
  });

  test('pending local Vehicle mutation wins over active snapshot and deleting tombstone', async () => {
    const localId = await vehiclesTable.add({
      userId, nickname: 'Pending local', model: 'Toyota Camry', year: 2024,
      createdAt, updatedAt: createdAt, syncRevision: 1,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: String(localId), remoteId: 'pending-vehicle',
      createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'vehicle-pending', userId, entityType: 'vehicle',
      localId: String(localId), remoteId: 'pending-vehicle', operationType: 'update',
      payload: { nickname: 'Pending local' }, createdAt, status: 'pending', attemptCount: 0,
    });

    const active = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ nickname: 'Cloud overwrite' }, 'pending-vehicle'),
    ]);
    const deleting = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ lifecycle: 'deleting', revision: 3 }, 'pending-vehicle'),
    ]);
    expect(active.skippedPending).toBe(1);
    expect(deleting.skippedPending).toBe(1);
    expect((await vehiclesTable.get(localId))?.nickname).toBe('Pending local');
    expect((await vehiclesTable.get(localId))?.lifecycle).not.toBe('deleting');
  });

  test('does not adopt an ambiguous legacy match or a legacy row with pending work', async () => {
    for (let i = 0; i < 2; i++) {
      await vehiclesTable.add({
        userId, nickname: `Legacy ${i}`, model: 'Toyota Camry', year: 2024,
        createdAt, updatedAt: createdAt,
      });
    }
    const ambiguous = await materializeVehicleSnapshot(userId, [cloudSnapshot()]);
    expect(ambiguous.skippedUnmapped).toBe(1);
    expect(await syncIdentityMapTable.toArray()).toHaveLength(0);

    await vehiclesTable.clear();
    const localId = await vehiclesTable.add({
      userId, nickname: 'Legacy pending', model: 'Toyota Camry', year: 2024,
      createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'legacy-pending', userId, entityType: 'vehicle',
      localId: String(localId), remoteId: 'cloud-vehicle', operationType: 'update',
      payload: {}, createdAt, status: 'pending', attemptCount: 0,
    });
    const pending = await materializeVehicleSnapshot(userId, [cloudSnapshot()]);
    expect(pending.skippedPending).toBe(1);
    expect(await syncIdentityMapTable.toArray()).toHaveLength(0);
  });

  test('recreates an evicted mapped row at the same local ID and skips stale revisions', async () => {
    const localId = await vehiclesTable.add({
      userId, nickname: 'Original', model: 'Toyota Camry', year: 2024,
      createdAt, updatedAt: createdAt, syncRevision: 4,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: String(localId), remoteId: 'evicted-vehicle',
      createdAt, updatedAt: createdAt,
    });
    await vehiclesTable.delete(localId);
    const recreated = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ revision: 2 }, 'evicted-vehicle'),
    ]);
    expect(recreated.inserted).toBe(1);
    expect((await vehiclesTable.get(localId))?.nickname).toBe('Cloud vehicle');

    const stale = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ revision: 1, nickname: 'Stale cloud' }, 'evicted-vehicle'),
    ]);
    expect(stale.skippedStale).toBe(1);
    expect((await vehiclesTable.get(localId))?.nickname).toBe('Cloud vehicle');
  });

  test('fails closed for malformed local identity and cross-account identity collision', async () => {
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: 'not-a-number', remoteId: 'bad-local-id',
      createdAt, updatedAt: createdAt,
    });
    await expect(materializeVehicleSnapshot(userId, [
      cloudSnapshot({}, 'bad-local-id'),
    ])).rejects.toThrow(/invalid local ID/);

    await syncIdentityMapTable.clear();
    await vehiclesTable.add({
      userId: 'other-account', nickname: 'Other account', createdAt, updatedAt: createdAt,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: '1', remoteId: 'cross-account',
      createdAt, updatedAt: createdAt,
    });
    await expect(materializeVehicleSnapshot(userId, [
      cloudSnapshot({}, 'cross-account'),
    ])).rejects.toThrow(/another account/);
  });

  test('maps late parent identity into owned ReminderTypes without overwriting pending local intent', async () => {
    await reminderTypesTable.add({
      id: 'child-first-type',
      userId,
      name: 'Pending local edit',
      isCustom: true,
      vehicleId: 'late-cloud-vehicle',
    });
    await reminderTypesTable.add({
      id: 'foreign-child-type',
      userId: 'another-user',
      name: 'Foreign account type',
      isCustom: true,
      vehicleId: 'late-cloud-vehicle',
    });
    await syncOutboxTable.add({
      operationId: 'pending-reminder-type-edit',
      userId,
      entityType: 'reminderType',
      localId: 'child-first-type',
      remoteId: 'child-first-type-remote',
      operationType: 'update',
      payload: { name: 'Pending local edit' },
      dependsOnOperationIds: [],
      createdAt,
      status: 'blocked',
      attemptCount: 1,
      blockedReason: 'conflict',
    } as never);

    const result = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({}, 'late-cloud-vehicle'),
    ]);
    const vehicleIdentity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', 'late-cloud-vehicle'])
      .first();
    const [ownedType, foreignType] = await Promise.all([
      reminderTypesTable.get('child-first-type'),
      reminderTypesTable.get('foreign-child-type'),
    ]);

    expect(result.inserted).toBe(1);
    expect(ownedType).toEqual(expect.objectContaining({
      name: 'Pending local edit',
      vehicleId: vehicleIdentity?.localId,
    }));
    expect(foreignType?.vehicleId).toBe('late-cloud-vehicle');
    expect(await syncOutboxTable.where('operationId').equals('pending-reminder-type-edit').first()).toEqual(
      expect.objectContaining({
        status: 'blocked',
        payload: { name: 'Pending local edit' },
      }),
    );
  });

  test('allows a newer cloud snapshot after the only local Vehicle intent is superseded', async () => {
    const localId = await vehiclesTable.add({
      userId, nickname: 'Discarded local intent', model: 'Toyota Camry', year: 2024,
      createdAt, updatedAt: createdAt, syncRevision: 1,
    });
    await syncIdentityMapTable.add({
      userId, entityType: 'vehicle', localId: String(localId), remoteId: 'superseded-vehicle',
      remoteRevision: 1, createdAt, updatedAt: createdAt,
    });
    await syncOutboxTable.add({
      operationId: 'discarded-conflict', userId, entityType: 'vehicle',
      localId: String(localId), remoteId: 'superseded-vehicle', operationType: 'update',
      payload: { nickname: 'Discarded local intent' }, baseRevision: 1,
      createdAt, status: 'superseded', attemptCount: 1,
    });

    const result = await materializeVehicleSnapshot(userId, [
      cloudSnapshot({ revision: 2, nickname: 'Authoritative cloud value' }, 'superseded-vehicle'),
    ]);

    expect(result.updated).toBe(1);
    expect(result.skippedPending).toBe(0);
    expect((await vehiclesTable.get(localId))?.nickname).toBe('Authoritative cloud value');
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'vehicle', String(localId)])
      .first();
    expect(identity?.remoteRevision).toBe(2);
  });

});