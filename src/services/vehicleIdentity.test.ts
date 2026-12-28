import { afterEach, describe, expect, it } from 'vitest';
import { syncIdentityMapTable } from './localDb';
import { resolveVehicleIdentity, toLocalVehicleId } from './vehicleIdentity';

describe('vehicle identity boundary', () => {
  afterEach(async () => {
    await syncIdentityMapTable.clear();
  });

  it('resolves a local Dexie Vehicle key to its stable Firestore identity', async () => {
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'vehicle',
      localId: '42',
      remoteId: 'vehicle-cloud-42',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(resolveVehicleIdentity('user-1', '42')).resolves.toEqual({
      localId: '42',
      remoteId: 'vehicle-cloud-42',
    });
  });

  it('accepts an existing Firestore Vehicle ID and resolves it back to the local key', async () => {
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'vehicle',
      localId: '42',
      remoteId: 'vehicle-cloud-42',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(resolveVehicleIdentity('user-1', 'vehicle-cloud-42')).resolves.toEqual({
      localId: '42',
      remoteId: 'vehicle-cloud-42',
    });
  });

  it('normalizes Firestore child records to the local Vehicle key without changing other fields', async () => {
    await syncIdentityMapTable.add({
      userId: 'user-1',
      entityType: 'vehicle',
      localId: '42',
      remoteId: 'vehicle-cloud-42',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(toLocalVehicleId('user-1', {
      id: 'maintenance-1',
      vehicleId: 'vehicle-cloud-42',
      notes: 'Oil change',
    })).resolves.toEqual({
      id: 'maintenance-1',
      vehicleId: '42',
      notes: 'Oil change',
    });
  });

  it('fails closed when an account has no verified identity mapping', async () => {
    await expect(resolveVehicleIdentity('user-1', '42')).rejects.toThrow(
      'has no verified local/remote identity',
    );
  });
});
