import localDb, {
  partsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalPart,
} from './localDb';

export interface PartRemoteSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface PartSnapshotResult {
  inserted: number;
  updated: number;
  deleted: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  skippedInvalid: number;
}

const createResult = (): PartSnapshotResult => ({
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

function parseSnapshot(userId: string, snapshot: PartRemoteSnapshot) {
  if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim() ||
      !snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) {
    throw new Error('Part snapshot has invalid ID or data.');
  }
  const data = snapshot.data;
  if (data.userId !== userId) throw new Error('Part snapshot owner does not match the account.');
  if (data.vehicleId !== undefined &&
      (typeof data.vehicleId !== 'string' || !data.vehicleId.trim())) {
    throw new Error('Part snapshot has an invalid Vehicle reference.');
  }
  if (typeof data.name !== 'string' || !data.name.trim()) {
    throw new Error('Part name is required.');
  }
  if (typeof data.quantity !== 'number' || !Number.isFinite(data.quantity) || data.quantity < 0) {
    throw new Error('Part quantity must be non-negative and finite.');
  }
  if (data.minQuantity !== undefined &&
      (typeof data.minQuantity !== 'number' || !Number.isFinite(data.minQuantity) || data.minQuantity < 0)) {
    throw new Error('Part minimum quantity must be non-negative and finite.');
  }
  if (data.cost !== undefined &&
      (typeof data.cost !== 'number' || !Number.isFinite(data.cost) || data.cost < 0)) {
    throw new Error('Part cost must be non-negative and finite.');
  }
  for (const field of ['partNumber', 'notes']) {
    if (data[field] !== undefined && typeof data[field] !== 'string') {
      throw new Error(`Part ${field} must be a string.`);
    }
  }
  const createdAt = readDate(data.createdAt);
  const updatedAt = readDate(data.updatedAt);
  const purchaseDate = data.purchaseDate === undefined ? undefined : readDate(data.purchaseDate);
  if (!createdAt || !updatedAt || (data.purchaseDate !== undefined && !purchaseDate)) {
    throw new Error('Part snapshot contains an invalid date.');
  }
  if (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') {
    throw new Error('Part deletion marker must be boolean.');
  }
  const revision = data.revision === undefined ? 0 : data.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Part revision must be a non-negative safe integer.');
  }
  return {
    row: {
      id: snapshot.id,
      userId,
      ...(typeof data.vehicleId === 'string' ? { vehicleId: data.vehicleId } : {}),
      name: data.name,
      ...(typeof data.partNumber === 'string' ? { partNumber: data.partNumber } : {}),
      quantity: data.quantity,
      ...(typeof data.minQuantity === 'number' ? { minQuantity: data.minQuantity } : {}),
      ...(purchaseDate ? { purchaseDate } : {}),
      ...(typeof data.cost === 'number' ? { cost: data.cost } : {}),
      ...(typeof data.notes === 'string' ? { notes: data.notes } : {}),
      syncRevision: revision,
      createdAt,
      updatedAt,
    } satisfies LocalPart,
    revision,
    remoteDeleted: data.isDeleted === true,
  };
}

async function hasPendingMutation(userId: string, localId: string): Promise<boolean> {
  return (await syncOutboxTable
    .where('userId')
    .equals(userId)
    .filter((entry) =>
      entry.entityType === 'part' &&
      entry.localId === localId &&
      entry.status !== 'acknowledged' && entry.status !== 'superseded',
    )
    .count()) > 0;
}

/** Reconciles the complete server Part collection without overwriting local pending work. */
export async function reconcilePartSnapshots(
  userId: string,
  snapshots: PartRemoteSnapshot[],
  now = new Date(),
): Promise<PartSnapshotResult> {
  if (!userId.trim()) throw new Error('Part reconciliation requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Part reconciliation requires a valid timestamp.');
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
    [partsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const identityByRemote = new Map(
        identities.filter((entry) => entry.entityType === 'part')
          .map((entry) => [entry.remoteId, entry]),
      );

      for (const snapshot of snapshots) {
        try {
          if (counts.get(snapshot.id) !== 1) throw new Error('Part snapshot ID is duplicated.');
          const parsed = parseSnapshot(userId, snapshot);
          let localParentId: string | undefined;
          let parentLifecycle: string | undefined;
          if (parsed.row.vehicleId) {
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
            localParentId = parentIdentity.localId;
            parentLifecycle = parent.lifecycle;
          }

          const identity = identityByRemote.get(snapshot.id);
          const localId = identity?.localId ?? snapshot.id;
          const localIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([userId, 'part', localId])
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

          const existing = await partsTable.get(localId);
          if (existing && (existing.userId ?? 'local') !== userId) {
            result.skippedInvalid++;
            continue;
          }
          if (!identity && existing) {
            const exactLegacyMatch =
              String(existing.vehicleId ?? '') === String(localParentId ?? '') &&
              existing.name === parsed.row.name &&
              (existing.partNumber ?? '') === (parsed.row.partNumber ?? '') &&
              existing.quantity === parsed.row.quantity &&
              (existing.minQuantity ?? null) === (parsed.row.minQuantity ?? null) &&
              (existing.cost ?? null) === (parsed.row.cost ?? null) &&
              (existing.notes ?? '') === (parsed.row.notes ?? '') &&
              (existing.purchaseDate?.getTime() ?? null) === (parsed.row.purchaseDate?.getTime() ?? null) &&
              existing.createdAt.getTime() === parsed.row.createdAt.getTime();
            if (!exactLegacyMatch) { result.skippedInvalid++; continue; }
          }

          if (parsed.remoteDeleted) {
            if (existing) {
              await partsTable.delete(localId);
              result.deleted++;
            }
          } else {
            if (parentLifecycle === 'deleting') {
              result.skippedUnmapped++;
              continue;
            }
            await partsTable.put({
              ...parsed.row,
              id: localId,
              ...(localParentId ? { vehicleId: localParentId } : {}),
            });
            if (existing) result.updated++;
            else result.inserted++;
          }

          const timestamp = new Date(now.getTime());
          const values = {
            userId,
            entityType: 'part' as const,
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
          console.warn('Skipping invalid Part snapshot:', snapshot?.id ?? '(missing ID)', error);
        }
      }

      for (const identity of identityByRemote.values()) {
        if (seenRemoteIds.has(identity.remoteId) || identity.remoteDeleted) continue;
        if (await hasPendingMutation(userId, identity.localId)) {
          result.skippedPending++;
          continue;
        }
        const existing = await partsTable.get(identity.localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          result.skippedInvalid++;
          continue;
        }
        if (existing) {
          await partsTable.delete(identity.localId);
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
