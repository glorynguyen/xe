import { syncIdentityMapTable } from './localDb';

export interface VehicleIdentity {
  localId: string;
  remoteId: string;
}

/**
 * Resolve the public/local Vehicle key used by the UI to its Firestore identity.
 * Both directions are accepted because older call sites may already hold a
 * remote document ID.
 */
export async function resolveVehicleIdentity(
  userId: string,
  vehicleId: string | number,
): Promise<VehicleIdentity> {
  const key = String(vehicleId);
  const local = await syncIdentityMapTable
    .where('[userId+entityType+localId]')
    .equals([userId, 'vehicle', key])
    .first();
  if (local) return { localId: local.localId, remoteId: local.remoteId };

  const remote = await syncIdentityMapTable
    .where('[userId+entityType+remoteId]')
    .equals([userId, 'vehicle', key])
    .first();
  if (remote) return { localId: remote.localId, remoteId: remote.remoteId };

  throw new Error(`Vehicle ${key} has no verified local/remote identity for account ${userId}.`);
}

/** Normalize Firestore child references back to the local Vehicle key exposed by Dexie. */
export async function toLocalVehicleId<T extends { vehicleId?: string | number }>(
  userId: string,
  record: T,
): Promise<T> {
  if (record.vehicleId === undefined || record.vehicleId === null) return record;
  const identity = await resolveVehicleIdentity(userId, record.vehicleId);
  return { ...record, vehicleId: identity.localId } as T;
}
