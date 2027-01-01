import { getPendingOutboxOperationsForEntity } from './outboxQueries';
import localDb, {
  inspectionChecklistStatesTable, inspectionLogsTable, syncIdentityMapTable,
  syncOutboxTable, vehiclesTable, type LocalInspectionChecklistState, type LocalInspectionLog,
} from './localDb';

export interface InspectionRemoteSnapshot { id: string; data: Record<string, unknown> }
export interface InspectionSnapshotResult {
  inserted: number; updated: number; deleted: number; skippedPending: number;
  skippedStale: number; skippedUnmapped: number; skippedInvalid: number;
}
const result = (): InspectionSnapshotResult => ({
  inserted: 0, updated: 0, deleted: 0, skippedPending: 0,
  skippedStale: 0, skippedUnmapped: 0, skippedInvalid: 0,
});
function readDate(value: unknown): Date | null {
  let date: Date | undefined;
  if (value instanceof Date) date = value;
  else if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') date = value.toDate();
  else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
}
function localVehicleId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && String(id) === value ? id : null;
}
async function pending(userId: string, entityType: 'inspectionChecklistState' | 'inspectionLog', localId: string) {
  return (await getPendingOutboxOperationsForEntity(userId, entityType, localId)).length > 0;
}

export async function materializeInspectionChecklistSnapshot(
  userId: string,
  snapshot: InspectionRemoteSnapshot,
  source: 'canonical' | 'legacy' = 'canonical',
) {
  if (!userId.trim()) throw new Error('Inspection checklist materialization requires an account ID.');
  const stats = result();
  const data = snapshot?.data;
  const updatedAt = readDate(data?.updatedAt);
  if (!snapshot?.id || !data || Array.isArray(data) || data.userId !== userId ||
      typeof data.vehicleId !== 'string' || !data.vehicleId.trim() || !updatedAt ||
      (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') ||
      !data.checkedItems || typeof data.checkedItems !== 'object' || Array.isArray(data.checkedItems) ||
      Object.values(data.checkedItems as Record<string, unknown>).some(value => typeof value !== 'boolean') ||
      snapshot.id !== `${userId}_${data.vehicleId}`) {
    stats.skippedInvalid++; return stats;
  }
  // Preserve the validated remote vehicle ID across the Dexie transaction callback.
  const vehicleId = data.vehicleId as string;
  await localDb.transaction('rw', [vehiclesTable, inspectionChecklistStatesTable, syncIdentityMapTable, syncOutboxTable], async () => {
    const vehicleIdentity = await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', vehicleId]).first();
    if (!vehicleIdentity) { stats.skippedUnmapped++; return; }
    const numericVehicleId = localVehicleId(vehicleIdentity.localId);
    if (numericVehicleId === null) { stats.skippedInvalid++; return; }
    const vehicle = await vehiclesTable.get(numericVehicleId);
    if (!vehicle || (vehicle.userId ?? 'local') !== userId) { stats.skippedInvalid++; return; }
    if (vehicleIdentity.remoteDeleted === true || vehicle.lifecycle === 'deleting') {
      stats.skippedUnmapped++; return;
    }
    const identity = await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'inspectionChecklistState', snapshot.id]).first();
    const localIdentity = await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals([userId, 'inspectionChecklistState', vehicleIdentity.localId]).first();
    if ((identity && identity.localId !== vehicleIdentity.localId) ||
        (localIdentity && localIdentity.remoteId !== snapshot.id)) {
      stats.skippedInvalid++; return;
    }
    if (await pending(userId, 'inspectionChecklistState', vehicleIdentity.localId)) { stats.skippedPending++; return; }
    const revision = updatedAt.getTime();
    if (source === 'legacy' && identity && identity.remoteSource !== 'legacy') {
      // Once a canonical remote-ID document has been observed, a fallback
      // local-ID document can never replace it, even if its timestamp is newer.
      stats.skippedStale++; return;
    }
    const replacingLegacy = source === 'canonical' && identity?.remoteSource === 'legacy';
    if (!replacingLegacy) {
      if (identity?.remoteRevision !== undefined && revision < identity.remoteRevision) { stats.skippedStale++; return; }
      // A local tombstone may be newer than the last server revision. Use the
      // strongest persisted watermark so an intermediate stale snapshot cannot
      // resurrect the deleted checklist before the delete reaches Firestore.
      const tombstoneWatermark = Math.max(
        identity?.remoteRevision ?? 0,
        identity?.updatedAt.getTime() ?? 0,
      );
      if (identity?.remoteDeleted && revision <= (tombstoneWatermark ?? Number.MAX_SAFE_INTEGER)) { stats.skippedStale++; return; }
    }
    const existing = await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleIdentity.localId).first();
    if (existing && (existing.userId ?? 'local') !== userId) { stats.skippedInvalid++; return; }
    if (!replacingLegacy && existing && existing.updatedAt > updatedAt) { stats.skippedStale++; return; }
    const values = {
      userId, entityType: 'inspectionChecklistState' as const, localId: vehicleIdentity.localId,
      remoteId: snapshot.id, remoteRevision: revision, remoteDeleted: data.isDeleted === true,
      remoteSource: source,
      createdAt: identity?.createdAt ?? new Date(), updatedAt,
    };
    if (identity?.id !== undefined) await syncIdentityMapTable.put({ ...identity, ...values, id: identity.id });
    else await syncIdentityMapTable.add(values);
    if (data.isDeleted === true) {
      if (existing) { await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleIdentity.localId).delete(); stats.deleted++; }
      return;
    }
    const row: LocalInspectionChecklistState = {
      userId, vehicleId: vehicleIdentity.localId,
      checkedItems: data.checkedItems as Record<string, boolean>, updatedAt,
    };
    await inspectionChecklistStatesTable.put(row);
    if (existing) stats.updated++; else stats.inserted++;
  });
  return stats;
}

/** Resolves canonical and legacy checklist documents, preferring canonical remote IDs. */
export async function reconcileInspectionChecklistSnapshots(
  userId: string,
  snapshots: InspectionRemoteSnapshot[],
): Promise<InspectionSnapshotResult> {
  if (!userId.trim()) throw new Error('Inspection checklist reconciliation requires an account ID.');
  const stats = result();
  const vehicleRows = await syncIdentityMapTable.where('userId').equals(userId).toArray();
  const vehicleByRemote = new Map(
    vehicleRows.filter((entry) => entry.entityType === 'vehicle').map((entry) => [entry.remoteId, entry]),
  );
  const vehicleByLocal = new Map(
    vehicleRows.filter((entry) => entry.entityType === 'vehicle').map((entry) => [entry.localId, entry]),
  );
  const selected = new Map<string, {
    identity: (typeof vehicleRows)[number];
    snapshot: InspectionRemoteSnapshot;
    canonical: boolean;
  }>();

  for (const snapshot of snapshots) {
    const prefix = `${userId}_`;
    if (!snapshot?.id?.startsWith(prefix)) { stats.skippedInvalid++; continue; }
    const suffix = snapshot.id.slice(prefix.length);
    const canonicalIdentity = vehicleByRemote.get(suffix);
    const identity = canonicalIdentity ?? vehicleByLocal.get(suffix);
    if (!identity) { stats.skippedUnmapped++; continue; }
    const canonical = Boolean(canonicalIdentity);
    const current = selected.get(identity.localId);
    if (!current || (canonical && !current.canonical)) {
      selected.set(identity.localId, { identity, snapshot, canonical });
    }
  }

  for (const { identity, snapshot, canonical } of selected.values()) {
    const data = snapshot.data;
    const hasKnownVehicleReference = data?.vehicleId === identity.localId ||
      data?.vehicleId === identity.remoteId;
    const normalized = data?.userId === userId && hasKnownVehicleReference
      ? {
          id: `${userId}_${identity.remoteId}`,
          data: { ...data, vehicleId: identity.remoteId },
        }
      : snapshot;
    const item = await materializeInspectionChecklistSnapshot(userId, normalized, canonical ? 'canonical' : 'legacy');
    stats.inserted += item.inserted;
    stats.updated += item.updated;
    stats.deleted += item.deleted;
    stats.skippedPending += item.skippedPending;
    stats.skippedStale += item.skippedStale;
    stats.skippedUnmapped += item.skippedUnmapped;
    stats.skippedInvalid += item.skippedInvalid;
  }
  return stats;
}

export async function materializeInspectionLogSnapshot(userId: string, snapshot: InspectionRemoteSnapshot) {
  if (!userId.trim()) throw new Error('Inspection log materialization requires an account ID.');
  const stats = result();
  const data = snapshot?.data;
  const date = readDate(data?.date);
  const updatedAt = readDate(data?.updatedAt);
  const isTombstone = data?.isDeleted === true;
  const validActiveLog = typeof data?.vehicleName === 'string' &&
    typeof data.itemCount === 'number' && Number.isSafeInteger(data.itemCount) &&
    data.itemCount >= 0 && typeof data.totalItems === 'number' &&
    Number.isSafeInteger(data.totalItems) && data.totalItems >= data.itemCount && Boolean(date);
  if (!snapshot?.id || !data || Array.isArray(data) || data.userId !== userId ||
      typeof data.vehicleId !== 'string' || !data.vehicleId.trim() ||
      (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') ||
      (isTombstone ? !updatedAt : !validActiveLog)) {
    stats.skippedInvalid++; return stats;
  }
  // The validation guard above establishes these runtime types. Capture them before
  // entering the transaction callback so TypeScript does not widen the properties back to unknown.
  const vehicleId = data.vehicleId as string;
  const vehicleName = data.vehicleName as string;
  const itemCount = data.itemCount as number;
  const totalItems = data.totalItems as number;
  await localDb.transaction('rw', [vehiclesTable, inspectionLogsTable, syncIdentityMapTable, syncOutboxTable], async () => {
    const vehicleIdentity = await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', vehicleId]).first();
    if (!vehicleIdentity) { stats.skippedUnmapped++; return; }
    const numericVehicleId = localVehicleId(vehicleIdentity.localId);
    if (numericVehicleId === null) { stats.skippedInvalid++; return; }
    const vehicle = await vehiclesTable.get(numericVehicleId);
    if (!vehicle || (vehicle.userId ?? 'local') !== userId) { stats.skippedInvalid++; return; }
    if (vehicleIdentity.remoteDeleted === true || vehicle.lifecycle === 'deleting') {
      stats.skippedUnmapped++; return;
    }
    if (await pending(userId, 'inspectionLog', snapshot.id)) { stats.skippedPending++; return; }
    const identity = await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'inspectionLog', snapshot.id]).first();
    const localIdentity = await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals([userId, 'inspectionLog', snapshot.id]).first();
    if ((identity && identity.localId !== snapshot.id) ||
        (localIdentity && localIdentity.remoteId !== snapshot.id)) {
      stats.skippedInvalid++; return;
    }
    const existing = await inspectionLogsTable.get(snapshot.id);
    if (existing && ((existing.userId ?? 'local') !== userId || existing.vehicleId !== vehicleIdentity.localId)) {
      stats.skippedInvalid++; return;
    }

    const revision = updatedAt?.getTime();
    if (data.isDeleted === true) {
      if (revision === undefined) { stats.skippedInvalid++; return; }
      if (identity?.remoteRevision !== undefined && revision <= identity.remoteRevision) {
        stats.skippedStale++; return;
      }
      if (existing) {
        await inspectionLogsTable.delete(snapshot.id);
        stats.deleted++;
      }
      const tombstone = {
        userId, entityType: 'inspectionLog' as const, localId: snapshot.id, remoteId: snapshot.id,
        remoteRevision: revision, remoteDeleted: true, remoteDeletedSource: 'remote-tombstone' as const,
        createdAt: identity?.createdAt ?? new Date(), updatedAt: new Date(),
      };
      if (identity?.id === undefined) await syncIdentityMapTable.add(tombstone);
      else await syncIdentityMapTable.put({ ...identity, ...tombstone, id: identity.id });
      return;
    }

    if (!date) { stats.skippedInvalid++; return; }

    // An absence-derived tombstone does not advance the server revision. It may
    // retain the last active revision, but its provenance lets a later authoritative
    // active snapshot repair it. A remote tombstone carries a delete revision and
    // rejects older (or unversioned legacy) active snapshots.
    if (identity?.remoteDeleted === true && identity.remoteDeletedSource === 'remote-tombstone' &&
        (identity.remoteRevision === undefined || revision === undefined || revision <= identity.remoteRevision)) {
      stats.skippedStale++; return;
    }
    if (identity?.remoteRevision !== undefined && revision !== undefined &&
        revision < identity.remoteRevision) {
      stats.skippedStale++; return;
    }

    const row: LocalInspectionLog = {
      id: snapshot.id, userId, vehicleId: vehicleIdentity.localId,
      vehicleName, date, itemCount, totalItems,
    };
    await inspectionLogsTable.put(row);
    const values = {
      userId, entityType: 'inspectionLog' as const, localId: snapshot.id, remoteId: snapshot.id,
      ...(revision !== undefined ? { remoteRevision: revision } : {}),
      remoteDeleted: false,
      remoteDeletedSource: undefined,
      createdAt: identity?.createdAt ?? new Date(),
      updatedAt: new Date(),
    };
    if (identity?.id === undefined) await syncIdentityMapTable.add(values);
    else await syncIdentityMapTable.put({ ...identity, ...values, id: identity.id });
    if (existing) stats.updated++; else stats.inserted++;
  });
  return stats;
}

export async function removeInspectionLogSnapshot(userId: string, remoteId: string) {
  if (!userId.trim() || !remoteId.trim()) throw new Error('Inspection log removal requires account and document IDs.');
  const stats = result();
  await localDb.transaction('rw', [inspectionLogsTable, syncIdentityMapTable, syncOutboxTable], async () => {
    if (await pending(userId, 'inspectionLog', remoteId)) { stats.skippedPending++; return; }
    const identity = await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'inspectionLog', remoteId]).first();
    const localId = identity?.localId ?? remoteId;
    const existing = await inspectionLogsTable.get(localId);
    if (existing && (existing.userId ?? 'local') !== userId) { stats.skippedInvalid++; return; }
    if (existing) { await inspectionLogsTable.delete(localId); stats.deleted++; }
    const now = new Date();
    if (identity?.id === undefined) await syncIdentityMapTable.add({
      userId, entityType: 'inspectionLog', localId, remoteId, remoteDeleted: true,
      remoteDeletedSource: 'remote-tombstone', createdAt: now, updatedAt: now,
    });
    else await syncIdentityMapTable.update(identity.id, {
      remoteDeleted: true, remoteDeletedSource: 'remote-tombstone', updatedAt: now,
    });
  });
  return stats;
}


/**
 * Reconciles a complete server-confirmed owner query. Only rows with a durable
 * cloud identity are candidates for absence deletion; local-only legacy rows
 * remain untouched. Pending local intent always wins.
 */
export async function reconcileInspectionLogsSnapshot(
  userId: string,
  snapshots: InspectionRemoteSnapshot[],
): Promise<InspectionSnapshotResult> {
  if (!userId.trim()) throw new Error('Inspection log reconciliation requires an account ID.');
  const stats = result();

  // Keep the full server snapshot, per-row materialization, pending checks and
  // absence tombstones in one read-write transaction. Local delete/upsert
  // transactions serialize against this transaction in every tab.
  await localDb.transaction(
    'rw',
    [vehiclesTable, inspectionLogsTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const remoteIds = new Set(snapshots.map((snapshot) => snapshot.id));
      const vehicleRows = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const vehicleByRemote = new Map(
        vehicleRows.filter((entry) => entry.entityType === 'vehicle').map((entry) => [entry.remoteId, entry]),
      );
      const vehicleByLocal = new Map(
        vehicleRows.filter((entry) => entry.entityType === 'vehicle').map((entry) => [entry.localId, entry]),
      );
      for (const snapshot of snapshots) {
        const referencedVehicleId = snapshot.data?.vehicleId;
        const vehicleIdentity = typeof referencedVehicleId === 'string'
          ? vehicleByRemote.get(referencedVehicleId) ?? vehicleByLocal.get(referencedVehicleId)
          : undefined;
        const normalized = vehicleIdentity && vehicleIdentity.localId === referencedVehicleId
          ? { ...snapshot, data: { ...snapshot.data, vehicleId: vehicleIdentity.remoteId } }
          : snapshot;
        const item = await materializeInspectionLogSnapshot(userId, normalized);
        stats.inserted += item.inserted;
        stats.updated += item.updated;
        stats.deleted += item.deleted;
        stats.skippedPending += item.skippedPending;
        stats.skippedStale += item.skippedStale;
        stats.skippedUnmapped += item.skippedUnmapped;
        stats.skippedInvalid += item.skippedInvalid;
      }

      for (const identity of vehicleRows) {
        if (identity.entityType !== 'inspectionLog' || remoteIds.has(identity.remoteId) || identity.remoteDeleted) continue;
        if (await pending(userId, 'inspectionLog', identity.localId)) {
          stats.skippedPending++;
          continue;
        }
        const existing = await inspectionLogsTable.get(identity.localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          stats.skippedInvalid++;
          continue;
        }
        if (existing) {
          await inspectionLogsTable.delete(identity.localId);
          stats.deleted++;
        }
        if (identity.id !== undefined) {
          await syncIdentityMapTable.update(identity.id, {
            remoteDeleted: true, remoteDeletedSource: 'snapshot-absence', updatedAt: new Date(),
          });
        }
      }
    },
  );
  return stats;
}
