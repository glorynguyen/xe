import localDb, {
  fuelRecordsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalFuelRecord,
} from './localDb';

export interface FuelRecordRemoteSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface FuelRecordSnapshotResult {
  inserted: number;
  updated: number;
  deleted: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  skippedInvalid: number;
}

const createResult = (): FuelRecordSnapshotResult => ({
  inserted: 0, updated: 0, deleted: 0, skippedPending: 0,
  skippedStale: 0, skippedUnmapped: 0, skippedInvalid: 0,
});

function readDate(value: unknown): Date | null {
  let date: Date | undefined;
  if (value instanceof Date) date = value;
  else if (value && typeof value === 'object' &&
      'toDate' in value && typeof value.toDate === 'function') date = value.toDate();
  else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
}

function localVehicleId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && String(id) === value ? id : null;
}

function parseSnapshot(userId: string, snapshot: FuelRecordRemoteSnapshot) {
  if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim() ||
      !snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) {
    throw new Error('Fuel Record snapshot has invalid ID or data.');
  }
  const data = snapshot.data;
  if (data.userId !== userId) throw new Error('Fuel Record snapshot owner does not match the account.');
  if (typeof data.vehicleId !== 'string' || !data.vehicleId.trim()) {
    throw new Error('Fuel Record snapshot has an invalid Vehicle reference.');
  }
  const date = readDate(data.date);
  const createdAt = readDate(data.createdAt);
  if (!date || !createdAt) throw new Error('Fuel Record snapshot has invalid dates.');
  if (typeof data.odometer !== 'number' || !Number.isSafeInteger(data.odometer) ||
      data.odometer < 0 || data.odometer > 10_000_000) {
    throw new Error('Fuel Record snapshot has an invalid odometer.');
  }
  if (typeof data.liters !== 'number' || !Number.isFinite(data.liters) ||
      data.liters <= 0 || data.liters > 10_000) {
    throw new Error('Fuel Record snapshot has invalid liters.');
  }
  if (typeof data.fullTank !== 'boolean') throw new Error('Fuel Record fullTank must be boolean.');
  if (data.totalCost !== undefined &&
      (typeof data.totalCost !== 'number' || !Number.isFinite(data.totalCost) || data.totalCost < 0)) {
    throw new Error('Fuel Record totalCost must be non-negative and finite.');
  }
  if (data.notes !== undefined && typeof data.notes !== 'string') {
    throw new Error('Fuel Record notes must be a string.');
  }
  if (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') {
    throw new Error('Fuel Record deletion marker must be boolean.');
  }
  const revision = data.revision === undefined ? 0 : data.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Fuel Record revision must be a non-negative safe integer.');
  }
  return {
    row: {
      id: snapshot.id,
      userId,
      vehicleId: data.vehicleId,
      date,
      odometer: data.odometer,
      liters: data.liters,
      ...(typeof data.totalCost === 'number' ? { totalCost: data.totalCost } : {}),
      fullTank: data.fullTank,
      ...(typeof data.notes === 'string' ? { notes: data.notes } : {}),
      createdAt,
    } satisfies LocalFuelRecord,
    revision,
    remoteDeleted: data.isDeleted === true,
  };
}

async function hasPendingMutation(userId: string, localId: string): Promise<boolean> {
  return (await syncOutboxTable
    .where('userId')
    .equals(userId)
    .filter((entry) =>
      entry.entityType === 'fuelRecord' &&
      entry.localId === localId &&
      entry.status !== 'acknowledged' && entry.status !== 'superseded',
    )
    .count()) > 0;
}

/** Reconciles a complete server-confirmed account Fuel collection into Dexie. */
export async function reconcileFuelRecordSnapshots(
  userId: string,
  snapshots: FuelRecordRemoteSnapshot[],
  now = new Date(),
): Promise<FuelRecordSnapshotResult> {
  if (!userId.trim()) throw new Error('Fuel Record reconciliation requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Fuel Record reconciliation requires a valid timestamp.');
  }
  const result = createResult();
  const counts = new Map<string, number>();
  const seenRemoteIds = new Set<string>();
  for (const snapshot of snapshots) {
    if (typeof snapshot?.id === 'string' && snapshot.id.trim()) {
      counts.set(snapshot.id, (counts.get(snapshot.id) ?? 0) + 1);
      seenRemoteIds.add(snapshot.id);
    }
  }

  await localDb.transaction(
    'rw',
    [fuelRecordsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const identityByRemote = new Map(
        identities.filter((entry) => entry.entityType === 'fuelRecord')
          .map((entry) => [entry.remoteId, entry]),
      );

      for (const snapshot of snapshots) {
        try {
          if (counts.get(snapshot.id) !== 1) throw new Error('Fuel Record snapshot ID is duplicated.');
          const parsed = parseSnapshot(userId, snapshot);
          const parentIdentity = await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'vehicle', parsed.row.vehicleId])
            .first();
          if (!parentIdentity || parentIdentity.remoteDeleted === true) {
            result.skippedUnmapped++;
            continue;
          }
          const parentId = localVehicleId(parentIdentity.localId);
          if (parentId === null) { result.skippedInvalid++; continue; }
          const parent = await vehiclesTable.get(parentId);
          if (!parent || (parent.userId ?? 'local') !== userId) {
            result.skippedInvalid++;
            continue;
          }

          const identity = identityByRemote.get(snapshot.id);
          const localId = identity?.localId ?? snapshot.id;
          const localIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([userId, 'fuelRecord', localId])
            .first();
          if (localIdentity && localIdentity.remoteId !== snapshot.id) {
            result.skippedInvalid++;
            continue;
          }
          if (await hasPendingMutation(userId, localId)) {
            result.skippedPending++;
            continue;
          }
          if (identity?.remoteDeleted && identity.remoteDeletedSource !== 'snapshot-absence' && !parsed.remoteDeleted) {
            result.skippedStale++;
            continue;
          }
          if (identity?.remoteRevision !== undefined &&
              parsed.revision < identity.remoteRevision) {
            result.skippedStale++;
            continue;
          }

          const existing = await fuelRecordsTable.get(localId);
          if (existing && (existing.userId ?? 'local') !== userId) {
            result.skippedInvalid++;
            continue;
          }
          if (!identity && existing) {
            const exactLegacyMatch =
              existing.vehicleId === parentIdentity.localId &&
              existing.date.getTime() === parsed.row.date.getTime() &&
              existing.odometer === parsed.row.odometer &&
              existing.liters === parsed.row.liters &&
              existing.fullTank === parsed.row.fullTank &&
              existing.createdAt.getTime() === parsed.row.createdAt.getTime();
            if (!exactLegacyMatch) { result.skippedInvalid++; continue; }
          }

          if (parsed.remoteDeleted) {
            if (existing) {
              await fuelRecordsTable.delete(localId);
              result.deleted++;
            }
          } else {
            if (parent.lifecycle === 'deleting') {
              result.skippedUnmapped++;
              continue;
            }
            await fuelRecordsTable.put({
              ...parsed.row,
              id: localId,
              vehicleId: parentIdentity.localId,
            });
            if (existing) result.updated++;
            else result.inserted++;
          }

          const timestamp = new Date(now.getTime());
          const values = {
            userId,
            entityType: 'fuelRecord' as const,
            localId,
            remoteId: snapshot.id,
            remoteRevision: parsed.revision,
            remoteDeleted: parsed.remoteDeleted,
            remoteDeletedSource: parsed.remoteDeleted ? 'remote-tombstone' as const : undefined,
            createdAt: identity?.createdAt ?? timestamp,
            updatedAt: timestamp,
          };
          if (identity?.id !== undefined) {
            await syncIdentityMapTable.put({ ...identity, ...values, id: identity.id });
          } else {
            await syncIdentityMapTable.add(values);
          }
        } catch (error) {
          result.skippedInvalid++;
          console.warn('Skipping invalid Fuel Record snapshot:', snapshot?.id ?? '(missing ID)', error);
        }
      }

      for (const identity of identityByRemote.values()) {
        if (seenRemoteIds.has(identity.remoteId) || identity.remoteDeleted) continue;
        if (await hasPendingMutation(userId, identity.localId)) {
          result.skippedPending++;
          continue;
        }
        const existing = await fuelRecordsTable.get(identity.localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          result.skippedInvalid++;
          continue;
        }
        if (existing) {
          await fuelRecordsTable.delete(identity.localId);
          result.deleted++;
        }
        await syncIdentityMapTable.put({
          ...identity,
          remoteDeleted: true,
          remoteDeletedSource: 'snapshot-absence' as const,
          updatedAt: new Date(now.getTime()),
        });
      }
    },
  );

  return result;
}
