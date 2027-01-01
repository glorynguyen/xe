import localDb, {
  oilChangesTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalOilChange,
} from './localDb';

export interface OilChangeRemoteSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface OilChangeSnapshotResult {
  inserted: number;
  updated: number;
  deleted: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  skippedInvalid: number;
}

const createResult = (): OilChangeSnapshotResult => ({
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

function numericLocalId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && String(id) === value ? id : null;
}

function parseSnapshot(userId: string, snapshot: OilChangeRemoteSnapshot) {
  if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim() ||
      !snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) {
    throw new Error('Legacy Oil Change snapshot has invalid ID or data.');
  }
  const data = snapshot.data;
  if (data.userId !== userId) throw new Error('Legacy Oil Change snapshot owner does not match the account.');
  if (typeof data.vehicleId !== 'string' || !data.vehicleId.trim()) {
    throw new Error('Legacy Oil Change Vehicle reference is invalid.');
  }
  const date = readDate(data.date);
  const createdAt = readDate(data.createdAt);
  if (!date || !createdAt) throw new Error('Legacy Oil Change dates are invalid.');
  if (typeof data.odometer !== 'number' || !Number.isSafeInteger(data.odometer) ||
      data.odometer < 0 || data.odometer > 10_000_000) {
    throw new Error('Legacy Oil Change odometer is invalid.');
  }
  if (data.notes !== undefined && typeof data.notes !== 'string') {
    throw new Error('Legacy Oil Change notes must be a string.');
  }
  if (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') {
    throw new Error('Legacy Oil Change deletion marker must be boolean.');
  }
  const revision = data.revision === undefined ? 0 : data.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Legacy Oil Change revision is invalid.');
  }
  return {
    remoteVehicleId: data.vehicleId,
    row: {
      userId,
      date,
      odometer: data.odometer,
      ...(typeof data.notes === 'string' ? { notes: data.notes } : {}),
      createdAt,
      syncRevision: revision,
    } as Omit<LocalOilChange, 'id' | 'vehicleId'>,
    revision,
    remoteDeleted: data.isDeleted === true,
  };
}

function requireNumericOilChangeKey(key: unknown): number {
  if (typeof key !== 'number' || !Number.isSafeInteger(key) || key <= 0) {
    throw new Error('Dexie returned a non-numeric key for a legacy Oil Change.');
  }
  return key;
}

async function hasPendingMutation(userId: string, localId: string): Promise<boolean> {
  return (await syncOutboxTable
    .where('userId')
    .equals(userId)
    .filter((entry) =>
      entry.entityType === 'oilChange' &&
      entry.localId === localId &&
      entry.status !== 'acknowledged' && entry.status !== 'superseded',
    )
    .count()) > 0;
}

function matchesLegacyRow(row: LocalOilChange, parsed: ReturnType<typeof parseSnapshot>, localVehicleId: number) {
  return row.vehicleId === localVehicleId &&
    row.date.getTime() === parsed.row.date.getTime() &&
    row.odometer === parsed.row.odometer &&
    (row.notes ?? '') === (parsed.row.notes ?? '') &&
    row.createdAt.getTime() === parsed.row.createdAt.getTime();
}

/** Reconciles the complete server-confirmed legacy oilChanges collection into numeric-ID Dexie rows. */
export async function reconcileOilChangeSnapshots(
  userId: string,
  snapshots: OilChangeRemoteSnapshot[],
  now = new Date(),
): Promise<OilChangeSnapshotResult> {
  if (!userId.trim()) throw new Error('Legacy Oil Change reconciliation requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Legacy Oil Change reconciliation requires a valid timestamp.');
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
    [oilChangesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const oilChangeIdentities = identities.filter((entry) => entry.entityType === 'oilChange');
      const identityByRemote = new Map(
        oilChangeIdentities.map((entry) => [entry.remoteId, entry]),
      );
      const identityByLocal = new Map(
        oilChangeIdentities.map((entry) => [entry.localId, entry]),
      );

      for (const snapshot of snapshots) {
        try {
          if (counts.get(snapshot.id) !== 1) throw new Error('Legacy Oil Change snapshot ID is duplicated.');
          const parsed = parseSnapshot(userId, snapshot);
          const parentIdentity = await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'vehicle', parsed.remoteVehicleId])
            .first();
          if (!parentIdentity || parentIdentity.remoteDeleted === true) {
            result.skippedUnmapped++;
            continue;
          }
          const localVehicleId = numericLocalId(parentIdentity.localId);
          if (localVehicleId === null) { result.skippedInvalid++; continue; }
          const parent = await vehiclesTable.get(localVehicleId);
          if (!parent || (parent.userId ?? 'local') !== userId) {
            result.skippedInvalid++;
            continue;
          }

          const identity = identityByRemote.get(snapshot.id);
          let localId = identity?.localId ?? '';
          let numericId = localId ? numericLocalId(localId) : null;
          if (identity && numericId === null && !parsed.remoteDeleted) {
            result.skippedInvalid++;
            continue;
          }

          if (!identity) {
            const candidates = (await oilChangesTable.where('userId').equals(userId).toArray())
              .filter((row) => matchesLegacyRow(row, parsed, localVehicleId));
            if (candidates.length > 1) { result.skippedInvalid++; continue; }
            if (candidates.length === 1) {
              const candidateId = candidates[0].id;
              const candidateIdentity = candidateId === undefined
                ? undefined
                : identityByLocal.get(String(candidateId));
              // A numeric Dexie ID is local to this installation. Never bind a
              // second cloud document to a row already mapped to another remote ID.
              if (candidateIdentity && candidateIdentity.remoteId !== snapshot.id) {
                numericId = null;
                localId = '';
              } else {
                numericId = candidateId ?? null;
                localId = numericId === null ? '' : String(numericId);
              }
            }
          } else {
            const localIdentity = identityByLocal.get(identity.localId);
            if (localIdentity && localIdentity.remoteId !== snapshot.id) {
              result.skippedInvalid++;
              continue;
            }
          }

          if (localId && await hasPendingMutation(userId, localId)) {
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

          if (parsed.remoteDeleted) {
            if (numericId !== null) {
              const existing = await oilChangesTable.get(numericId);
              if (existing && (existing.userId ?? 'local') !== userId) {
                result.skippedInvalid++;
                continue;
              }
              if (existing) {
                await oilChangesTable.delete(numericId);
                result.deleted++;
              }
            }
            localId = localId || `remote:${snapshot.id}`;
          } else {
            if (parent.lifecycle === 'deleting') {
              result.skippedUnmapped++;
              continue;
            }
            if (numericId === null) {
              numericId = requireNumericOilChangeKey(await oilChangesTable.add({
                ...parsed.row,
                vehicleId: localVehicleId,
              }));
              localId = String(numericId);
              result.inserted++;
            } else {
              const existing = await oilChangesTable.get(numericId);
              if (existing && (existing.userId ?? 'local') !== userId) {
                result.skippedInvalid++;
                continue;
              }
              await oilChangesTable.put({
                ...parsed.row,
                id: numericId,
                vehicleId: localVehicleId,
              });
              if (existing) result.updated++;
              else result.inserted++;
            }
          }

          const timestamp = new Date(now.getTime());
          const values = {
            userId,
            entityType: 'oilChange' as const,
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
            identityByLocal.set(localId, { ...identity, ...values });
          } else {
            await syncIdentityMapTable.add(values);
            const newIdentity = { ...values };
            identityByRemote.set(snapshot.id, newIdentity as NonNullable<typeof identity>);
            identityByLocal.set(localId, newIdentity as NonNullable<typeof identity>);
          }
        } catch (error) {
          result.skippedInvalid++;
          console.warn('Skipping invalid legacy Oil Change snapshot:', snapshot?.id ?? '(missing ID)', error);
        }
      }

      for (const identity of identityByRemote.values()) {
        if (seenRemoteIds.has(identity.remoteId) || identity.remoteDeleted) continue;
        if (await hasPendingMutation(userId, identity.localId)) {
          result.skippedPending++;
          continue;
        }
        const localId = numericLocalId(identity.localId);
        if (localId === null) { result.skippedInvalid++; continue; }
        const existing = await oilChangesTable.get(localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          result.skippedInvalid++;
          continue;
        }
        if (existing) {
          await oilChangesTable.delete(localId);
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
