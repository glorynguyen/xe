import { afterEach, describe, expect, test } from 'vitest';
import {
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from './localDb';
import { materializeVehicleSnapshot } from './vehicleSnapshotReconciliation';

describe('Vehicle snapshot reconciliation with legacy local rows', () => {
  afterEach(async () => {
    await Promise.all([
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
