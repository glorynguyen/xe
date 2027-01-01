import { getPendingOutboxOperationsForEntity } from './outboxQueries';
import localDb, {
  vehicleDocumentsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalVehicleDocument,
} from './localDb';

export interface VehicleDocumentRemoteSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface VehicleDocumentSnapshotResult {
  inserted: number;
  updated: number;
  deleted: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  skippedInvalid: number;
}

const createResult = (): VehicleDocumentSnapshotResult => ({
  inserted: 0,
  updated: 0,
  deleted: 0,
  skippedPending: 0,
  skippedStale: 0,
  skippedUnmapped: 0,
  skippedInvalid: 0,
});

function readDate(value: unknown): Date | null {
  let date: Date | undefined;
  if (value instanceof Date) date = value;
  else if (
    value && typeof value === 'object' &&
    'toDate' in value && typeof value.toDate === 'function'
  ) date = value.toDate();
  else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
}

function validLocalVehicleId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && String(id) === value ? id : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

async function hasPendingMutation(userId: string, localId: string): Promise<boolean> {
  return (await getPendingOutboxOperationsForEntity(userId, 'vehicleDocument', localId)).length > 0;
}

function parseSnapshot(
  userId: string,
  snapshot: VehicleDocumentRemoteSnapshot,
): { row: LocalVehicleDocument; remoteDeleted: boolean; watermark: number } {
  if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim() || !isRecord(snapshot.data)) {
    throw new Error('Vehicle Document snapshot has an invalid ID or data object.');
  }
  const data = snapshot.data;
  if (data.userId !== userId) throw new Error('Vehicle Document snapshot owner does not match the account.');
  if (typeof data.vehicleId !== 'string' || !data.vehicleId.trim()) {
    throw new Error('Vehicle Document snapshot has an invalid Vehicle reference.');
  }
  if (typeof data.type !== 'string' || !data.type.trim() ||
      typeof data.title !== 'string' || !data.title.trim()) {
    throw new Error('Vehicle Document snapshot requires a type and title.');
  }
  const expiryDate = readDate(data.expiryDate);
  const createdAt = readDate(data.createdAt);
  const updatedAt = readDate(data.updatedAt);
  const issueDate = data.issueDate === undefined ? undefined : readDate(data.issueDate);
  if (!expiryDate || !createdAt || !updatedAt ||
      (data.issueDate !== undefined && !issueDate)) {
    throw new Error('Vehicle Document snapshot contains an invalid date.');
  }
  if (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') {
    throw new Error('Vehicle Document deletion marker must be boolean.');
  }
  const revision = data.revision === undefined ? 0 : data.revision;
  if (!Number.isSafeInteger(revision) || (revision as number) < 0) {
    throw new Error('Vehicle Document revision must be a non-negative safe integer.');
  }
  if (data.cost !== undefined &&
      (typeof data.cost !== 'number' || !Number.isFinite(data.cost) || data.cost < 0)) {
    throw new Error('Vehicle Document cost must be a non-negative finite number.');
  }
  for (const field of ['provider', 'policyNumber', 'currency', 'notes']) {
    if (data[field] !== undefined && typeof data[field] !== 'string') {
      throw new Error(`Vehicle Document ${field} must be a string.`);
    }
  }
  if (data.receiptPhotos !== undefined &&
      (!Array.isArray(data.receiptPhotos) ||
       data.receiptPhotos.some((photo) =>
         !isRecord(photo) || typeof photo.id !== 'string' || !photo.id ||
         typeof photo.size !== 'number' || !Number.isSafeInteger(photo.size) || photo.size < 0
       ))) {
    throw new Error('Vehicle Document receipt photo references are invalid.');
  }

  return {
    row: {
      id: snapshot.id,
      userId,
      vehicleId: data.vehicleId,
      type: data.type,
      title: data.title,
      ...(typeof data.provider === 'string' ? { provider: data.provider } : {}),
      ...(typeof data.policyNumber === 'string' ? { policyNumber: data.policyNumber } : {}),
      ...(issueDate ? { issueDate } : {}),
      expiryDate,
      ...(typeof data.cost === 'number' ? { cost: data.cost } : {}),
      ...(typeof data.currency === 'string' ? { currency: data.currency } : {}),
      ...(typeof data.notes === 'string' ? { notes: data.notes } : {}),
      ...(Array.isArray(data.receiptPhotos) ? { receiptPhotos: data.receiptPhotos as LocalVehicleDocument['receiptPhotos'] } : {}),
      createdAt,
      updatedAt,
    },
    remoteDeleted: data.isDeleted === true,
    watermark: revision as number,
  };
}

/**
 * Reconciles a complete, server-confirmed owner-scoped collection snapshot.
 * Pending local mutations always win. Missing remote documents are treated as
 * deletions only after the full server snapshot has been received.
 */
export async function reconcileVehicleDocumentSnapshots(
  userId: string,
  snapshots: VehicleDocumentRemoteSnapshot[],
  now = new Date(),
): Promise<VehicleDocumentSnapshotResult> {
  if (!userId.trim()) throw new Error('Vehicle Document reconciliation requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle Document reconciliation requires a valid timestamp.');
  }

  const result = createResult();
  const seenRemoteIds = new Set<string>();
  const counts = new Map<string, number>();
  for (const snapshot of snapshots) {
    if (typeof snapshot?.id === 'string' && snapshot.id.trim()) {
      const id = snapshot.id.trim();
      counts.set(id, (counts.get(id) ?? 0) + 1);
      seenRemoteIds.add(id);
    }
  }

  await localDb.transaction(
    'rw',
    [vehicleDocumentsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const identityByRemote = new Map(
        identities.filter((entry) => entry.entityType === 'vehicleDocument')
          .map((entry) => [entry.remoteId, entry]),
      );

      for (const snapshot of snapshots) {
        try {
          if (counts.get(snapshot.id) !== 1) {
            throw new Error(`Duplicate Vehicle Document remote ID: ${snapshot.id}`);
          }
          const parsed = parseSnapshot(userId, snapshot);
          const parentIdentity = await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'vehicle', parsed.row.vehicleId])
            .first();
          if (!parentIdentity || parentIdentity.remoteDeleted === true) {
            // A retained local Vehicle row does not make a remotely tombstoned
            // parent eligible for new child materialization.
            result.skippedUnmapped++;
            continue;
          }
          const parentLocalId = validLocalVehicleId(parentIdentity.localId);
          if (parentLocalId === null) {
            result.skippedInvalid++;
            continue;
          }
          const parent = await vehiclesTable.get(parentLocalId);
          if (!parent || (parent.userId ?? 'local') !== userId) {
            result.skippedInvalid++;
            continue;
          }

          const identity = identityByRemote.get(snapshot.id);
          const localId = identity?.localId ?? snapshot.id;
          const localIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([userId, 'vehicleDocument', localId])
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
              parsed.watermark < identity.remoteRevision) {
            result.skippedStale++;
            continue;
          }

          const existing = await vehicleDocumentsTable.get(localId);
          if (existing && (existing.userId ?? 'local') !== userId) {
            result.skippedInvalid++;
            continue;
          }
          if (!identity && existing) {
            // Adopt a legacy local row only when its full stable fingerprint
            // matches this cloud document. Never overwrite an unrelated row
            // merely because a remote document ID collides with a local key.
            const matchesLegacyRow =
              existing.vehicleId === parentIdentity.localId &&
              existing.type === parsed.row.type &&
              existing.title === parsed.row.title &&
              existing.expiryDate.getTime() === parsed.row.expiryDate.getTime() &&
              existing.createdAt.getTime() === parsed.row.createdAt.getTime();
            if (!matchesLegacyRow) {
              result.skippedInvalid++;
              continue;
            }
          }
          if (parsed.remoteDeleted) {
            if (existing) {
              await vehicleDocumentsTable.delete(localId);
              result.deleted++;
            }
          } else {
            if (parent.lifecycle === 'deleting') {
              result.skippedUnmapped++;
              continue;
            }
            const row = { ...parsed.row, id: localId, vehicleId: parentIdentity.localId };
            await vehicleDocumentsTable.put(row);
            if (existing) result.updated++;
            else result.inserted++;
          }

          const timestamp = new Date(now.getTime());
          const values = {
            userId,
            entityType: 'vehicleDocument' as const,
            localId,
            remoteId: snapshot.id,
            remoteRevision: parsed.watermark,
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
          console.warn('Skipping invalid Vehicle Document snapshot:', snapshot?.id ?? '(missing ID)', error);
        }
      }

      // A server-confirmed full collection view is authoritative for documents
      // previously materialized for this account. Preserve any pending local work.
      for (const identity of identityByRemote.values()) {
        if (seenRemoteIds.has(identity.remoteId) || identity.remoteDeleted) continue;
        if (await hasPendingMutation(userId, identity.localId)) {
          result.skippedPending++;
          continue;
        }
        const localId = identity.localId;
        const existing = await vehicleDocumentsTable.get(localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          result.skippedInvalid++;
          continue;
        }
        if (existing) {
          await vehicleDocumentsTable.delete(localId);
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
