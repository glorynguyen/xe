import localDb, {
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
  type LocalInspectionChecklistState,
  type LocalInspectionLog,
} from './localDb';

export interface InspectionRemoteSnapshot {
  id: string;
  data: Record<string, unknown>;
}

function asDate(value: unknown, field: string): Date {
  const date = value instanceof Date
    ? value
    : value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function'
      ? value.toDate()
      : typeof value === 'string' || typeof value === 'number'
        ? new Date(value)
        : null;
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new Error(`Inspection snapshot has an invalid ${field}.`);
  }
  return date;
}

function hasPendingOperation(operations: Array<{ status: string }>): boolean {
  return operations.some((operation) => operation.status !== 'acknowledged');
}

export interface InspectionMaterializationResult {
  inserted: number;
  updated: number;
  deleted: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  skippedInvalid: number;
}

/** Applies a canonical checklist snapshot without overwriting pending local intent. */
export async function materializeInspectionChecklistSnapshot(
  userId: string,
  localVehicleId: string,
  remoteDocumentId: string,
  expectedRemoteVehicleId: string,
  data: Record<string, unknown> | null,
): Promise<InspectionMaterializationResult> {
  if (!userId.trim() || !localVehicleId.trim() || !remoteDocumentId.trim() || !expectedRemoteVehicleId.trim()) {
    throw new Error('Inspection checklist materialization requires stable account and identity keys.');
  }
  const result: InspectionMaterializationResult = {
    inserted: 0, updated: 0, deleted: 0, skippedPending: 0,
    skippedStale: 0, skippedUnmapped: 0, skippedInvalid: 0,
  };
  if (data === null) return result;
  if (data.userId !== userId || data.vehicleId !== expectedRemoteVehicleId) {
    result.skippedInvalid += 1;
    return result;
  }
  let updatedAt: Date;
  let checkedItems: Record<string, boolean>;
  try {
    if (data.isDeleted !== undefined && typeof data.isDeleted !== 'boolean') {
      throw new Error('Inspection checklist snapshot has invalid deletion state.');
    }
    updatedAt = asDate(data.updatedAt, 'updatedAt');
    if (data.checkedItems === null || typeof data.checkedItems !== 'object' || Array.isArray(data.checkedItems)) {
      throw new Error('Inspection checklist snapshot has invalid checkedItems.');
    }
    checkedItems = {};
    for (const [key, value] of Object.entries(data.checkedItems as Record<string, unknown>)) {
      if (typeof value !== 'boolean') throw new Error('Inspection checklist item values must be boolean.');
      checkedItems[key] = value;
    }
  } catch {
    result.skippedInvalid += 1;
    return result;
  }

  await localDb.transaction(
    'rw',
    [inspectionChecklistStatesTable, syncIdentityMapTable, syncOutboxTable, vehiclesTable],
    async () => {
      const pending = await syncOutboxTable
        .where('[userId+entityType+localId+sequence]')
        .between(
          [userId, 'inspectionChecklistState', localVehicleId, 0],
          [userId, 'inspectionChecklistState', localVehicleId, Number.MAX_SAFE_INTEGER],
        )
        .toArray();
      if (hasPendingOperation(pending)) {
        result.skippedPending += 1;
        return;
      }

      const vehicleIdentity = await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([userId, 'vehicle', expectedRemoteVehicleId])
        .first();
      const numericVehicleId = Number(localVehicleId);
      const localVehicle = Number.isSafeInteger(numericVehicleId) && numericVehicleId > 0
        ? await vehiclesTable.get(numericVehicleId)
        : undefined;
      if (!vehicleIdentity || vehicleIdentity.localId !== localVehicleId ||
          !localVehicle || (localVehicle.userId ?? 'local') !== userId) {
        result.skippedUnmapped += 1;
        return;
      }
      const identity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([userId, 'inspectionChecklistState', localVehicleId])
        .first();
      if (identity && identity.remoteId !== remoteDocumentId) {
        result.skippedInvalid += 1;
        return;
      }
      const existing = await inspectionChecklistStatesTable.where('vehicleId').equals(localVehicleId).first();
      if (existing && (existing.userId ?? 'local') !== userId) {
        result.skippedInvalid += 1;
        return;
      }
      if (identity?.remoteDeleted && identity.updatedAt >= updatedAt) {
        result.skippedStale += 1;
        return;
      }
      if (existing && existing.updatedAt > updatedAt) {
        result.skippedStale += 1;
        return;
      }

      const nextIdentity = {
        userId,
        entityType: 'inspectionChecklistState' as const,
        localId: localVehicleId,
        remoteId: remoteDocumentId,
        remoteDeleted: data.isDeleted === true,
        createdAt: identity?.createdAt ?? new Date(),
        updatedAt,
      };
      if (identity?.id !== undefined) await syncIdentityMapTable.put({ ...identity, ...nextIdentity, id: identity.id });
      else await syncIdentityMapTable.add(nextIdentity);

      if (data.isDeleted === true) {
        if (existing) {
          await inspectionChecklistStatesTable.where('vehicleId').equals(localVehicleId).delete();
          result.deleted += 1;
        }
        return;
      }
      const next: LocalInspectionChecklistState = {
        userId,
        vehicleId: localVehicleId,
        checkedItems,
        updatedAt,
      };
      await inspectionChecklistStatesTable.put(next);
      if (existing) result.updated += 1;
      else result.inserted += 1;
    },
  );
  return result;
}

/** Applies a complete owner-scoped log query; absent remote IDs represent deletions. */
export async function materializeInspectionLogsSnapshot(
  userId: string,
  snapshots: InspectionRemoteSnapshot[],
): Promise<InspectionMaterializationResult> {
  if (!userId.trim()) throw new Error('Inspection log materialization requires an account ID.');
  const result: InspectionMaterializationResult = {
    inserted: 0, updated: 0, deleted: 0, skippedPending: 0,
    skippedStale: 0, skippedUnmapped: 0, skippedInvalid: 0,
  };
  const valid = new Map<string, LocalInspectionLog>();
  const observedRemoteIds = new Set<string>();
  const ids = new Set<string>();

  for (const snapshot of snapshots) {
    try {
      if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim() || ids.has(snapshot.id)) {
        throw new Error('Inspection log snapshot has a missing or duplicate ID.');
      }
      ids.add(snapshot.id);
      observedRemoteIds.add(snapshot.id);
      const data = snapshot.data;
      if (data.userId !== userId || typeof data.vehicleId !== 'string' || !data.vehicleId.trim()) {
        throw new Error('Inspection log snapshot has invalid ownership or Vehicle identity.');
      }
      if (typeof data.vehicleName !== 'string' ||
          typeof data.itemCount !== 'number' || !Number.isSafeInteger(data.itemCount) || data.itemCount < 0 ||
          typeof data.totalItems !== 'number' || !Number.isSafeInteger(data.totalItems) ||
          data.totalItems < data.itemCount) {
        throw new Error('Inspection log snapshot has invalid fields.');
      }
      valid.set(snapshot.id, {
        id: snapshot.id,
        userId,
        vehicleId: data.vehicleId,
        vehicleName: data.vehicleName,
        date: asDate(data.date, 'date'),
        itemCount: data.itemCount,
        totalItems: data.totalItems,
      });
    } catch {
      result.skippedInvalid += 1;
    }
  }

  await localDb.transaction(
    'rw',
    [inspectionLogsTable, syncIdentityMapTable, syncOutboxTable, vehiclesTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray()
        .then((rows) => rows.filter((item) => item.entityType === 'inspectionLog'));
      const vehicleIdentities = await syncIdentityMapTable.where('userId').equals(userId).toArray()
        .then((rows) => rows.filter((item) => item.entityType === 'vehicle'));
      const localVehicleByRemote = new Map(vehicleIdentities.map((item) => [item.remoteId, item.localId]));

      for (const [remoteId, remoteLog] of valid) {
        const localVehicleId = localVehicleByRemote.get(remoteLog.vehicleId);
        const numericVehicleId = localVehicleId ? Number(localVehicleId) : Number.NaN;
        const localVehicle = Number.isSafeInteger(numericVehicleId) && numericVehicleId > 0
          ? await vehiclesTable.get(numericVehicleId)
          : undefined;
        if (!localVehicleId || !localVehicle || (localVehicle.userId ?? 'local') !== userId) {
          result.skippedUnmapped += 1;
          continue;
        }
        const identity = identities.find((item) => item.localId === remoteId);
        const remoteIdentity = identities.find((item) => item.remoteId === remoteId);
        if ((identity && identity.remoteId !== remoteId) ||
            (remoteIdentity && remoteIdentity.localId !== remoteId)) {
          result.skippedInvalid += 1;
          continue;
        }
        if (identity?.remoteDeleted) {
          result.skippedStale += 1;
          continue;
        }
        const operations = await syncOutboxTable
          .where('[userId+entityType+localId+sequence]')
          .between(
            [userId, 'inspectionLog', remoteId, 0],
            [userId, 'inspectionLog', remoteId, Number.MAX_SAFE_INTEGER],
          )
          .toArray();
        if (hasPendingOperation(operations)) {
          result.skippedPending += 1;
          continue;
        }
        const existing = await inspectionLogsTable.get(remoteId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          result.skippedInvalid += 1;
          continue;
        }
        await inspectionLogsTable.put({ ...remoteLog, vehicleId: localVehicleId });
        if (!identity) {
          await syncIdentityMapTable.add({
            userId,
            entityType: 'inspectionLog',
            localId: remoteId,
            remoteId,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          identities.push({
            userId, entityType: 'inspectionLog', localId: remoteId, remoteId,
            createdAt: new Date(), updatedAt: new Date(),
          });
        }
        if (existing) result.updated += 1;
        else result.inserted += 1;
      }

      for (const identity of identities) {
        // A malformed document is not proof of remote deletion. Only reconcile
        // absence when its ID was absent from the complete snapshot entirely.
        if (observedRemoteIds.has(identity.remoteId)) continue;
        const operations = await syncOutboxTable
          .where('[userId+entityType+localId+sequence]')
          .between(
            [userId, 'inspectionLog', identity.localId, 0],
            [userId, 'inspectionLog', identity.localId, Number.MAX_SAFE_INTEGER],
          )
          .toArray();
        if (hasPendingOperation(operations)) {
          result.skippedPending += 1;
          continue;
        }
        const existing = await inspectionLogsTable.get(identity.localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          result.skippedInvalid += 1;
          continue;
        }
        if (existing) {
          await inspectionLogsTable.delete(identity.localId);
          result.deleted += 1;
        }
        if (identity.id !== undefined) await syncIdentityMapTable.delete(identity.id);
      }
    },
  );
  return result;
}
