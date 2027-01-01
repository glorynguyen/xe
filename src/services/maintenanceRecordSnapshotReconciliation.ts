import localDb, {
  maintenanceRecordsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalMaintenanceRecord,
} from './localDb';
import { DEFAULT_REMINDER_TYPES } from './defaults';

export interface FirestoreMaintenanceRecordSnapshot {
  id: string;
  data: Record<string, unknown>;
}

export interface MaintenanceRecordMaterializationResult {
  inserted: number;
  updated: number;
  skippedPending: number;
  skippedStale: number;
  skippedUnmapped: number;
  ignoredDeleted: number;
  skippedInvalid: number;
}

function asDate(value: unknown, field: string): Date {
  let date: Date | undefined;
  if (value instanceof Date) date = value;
  else if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  }
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new Error(`Maintenance Record snapshot has an invalid ${field}.`);
  }
  return date;
}

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Maintenance Record snapshot revision must be a non-negative safe integer.');
  }
  return value;
}

function mergeReceiptPhotoReferences(
  existing: LocalMaintenanceRecord['receiptPhotos'],
  remote: LocalMaintenanceRecord['receiptPhotos'] | undefined,
): LocalMaintenanceRecord['receiptPhotos'] {
  // Preserve legacy local-only references only when an older cloud document
  // has no receiptPhotos field. An explicit remote array (including []) is
  // authoritative because the record transaction journals photo upload/delete
  // intents atomically with its revision.
  return remote === undefined ? (existing ?? []) : remote;
}

function validLocalId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) {
    throw new Error(`Maintenance Record identity contains an invalid local ID: ${value}`);
  }
  return id;
}

/**
 * Mirrors owner-scoped Firestore records into Dexie without acknowledging work.
 * Any non-acknowledged local outbox operation wins over a cloud snapshot.
 */
export async function materializeMaintenanceRecordSnapshot(
  userId: string,
  snapshots: FirestoreMaintenanceRecordSnapshot[],
  now = new Date(),
): Promise<MaintenanceRecordMaterializationResult> {
  if (!userId.trim()) throw new Error('Maintenance Record materialization requires an account ID.');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Maintenance Record materialization requires a valid timestamp.');
  }

  const result: MaintenanceRecordMaterializationResult = {
    inserted: 0, updated: 0, skippedPending: 0, skippedStale: 0,
    skippedUnmapped: 0, ignoredDeleted: 0, skippedInvalid: 0,
  };

  // Validate each remote document independently. A malformed or foreign
  // document must never prevent unrelated valid documents from reaching Dexie.
  const idCounts = new Map<string, number>();
  for (const snapshot of snapshots) {
    const id = typeof snapshot?.id === 'string' ? snapshot.id.trim() : '';
    if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }

  const validSnapshots: FirestoreMaintenanceRecordSnapshot[] = [];
  for (const snapshot of snapshots) {
    try {
      if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim()) {
        throw new Error('Maintenance Record snapshot contains an empty remote ID.');
      }
      if (idCounts.get(snapshot.id.trim()) !== 1) {
        throw new Error(`Maintenance Record snapshot contains duplicate remote ID ${snapshot.id}.`);
      }
      if (!snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has invalid data.`);
      }
      if (snapshot.data.userId !== userId) {
        throw new Error(`Remote Maintenance Record ${snapshot.id} is not owned by account ${userId}.`);
      }
      readRevision(snapshot.data.revision);
      if (typeof snapshot.data.vehicleId !== 'string' || !snapshot.data.vehicleId.trim()) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has an invalid Vehicle ID.`);
      }
      if (typeof snapshot.data.reminderTypeId !== 'string' || !snapshot.data.reminderTypeId.trim()) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has an invalid Reminder Type ID.`);
      }
      asDate(snapshot.data.date, 'date');
      asDate(snapshot.data.createdAt, 'createdAt');
      if (typeof snapshot.data.odometer !== 'number' ||
          !Number.isSafeInteger(snapshot.data.odometer) ||
          snapshot.data.odometer < 0 || snapshot.data.odometer > 10_000_000) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has an invalid odometer.`);
      }
      if (snapshot.data.cost !== undefined &&
          (typeof snapshot.data.cost !== 'number' || !Number.isFinite(snapshot.data.cost) || snapshot.data.cost < 0)) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has an invalid cost.`);
      }
      if (snapshot.data.warrantyUntilDate !== undefined) {
        asDate(snapshot.data.warrantyUntilDate, 'warrantyUntilDate');
      }
      if (snapshot.data.warrantyUntilOdometer !== undefined &&
          (typeof snapshot.data.warrantyUntilOdometer !== 'number' ||
           !Number.isSafeInteger(snapshot.data.warrantyUntilOdometer) ||
           snapshot.data.warrantyUntilOdometer < 0 ||
           snapshot.data.warrantyUntilOdometer > 10_000_000)) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has an invalid warranty odometer.`);
      }
      if (snapshot.data.receiptPhotos !== undefined &&
          (!Array.isArray(snapshot.data.receiptPhotos) ||
           snapshot.data.receiptPhotos.some((photo) =>
             !photo || typeof photo !== 'object' || Array.isArray(photo) ||
             typeof (photo as Record<string, unknown>).id !== 'string' ||
             !(photo as Record<string, unknown>).id ||
             typeof (photo as Record<string, unknown>).size !== 'number' ||
             !Number.isSafeInteger((photo as Record<string, unknown>).size) ||
             ((photo as Record<string, unknown>).size as number) < 0))) {
        throw new Error(`Maintenance Record snapshot ${snapshot.id} has invalid receipt photo references.`);
      }
      validSnapshots.push(snapshot);
    } catch (error) {
      result.skippedInvalid += 1;
      console.warn('Skipping invalid Maintenance Record snapshot:', snapshot?.id ?? '(missing ID)', error);
    }
  }


  await localDb.transaction(
    'rw',
    [maintenanceRecordsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const vehicleIdentityByRemote = new Map(
        identities.filter((item) => item.entityType === 'vehicle')
          .map((item) => [item.remoteId, item]),
      );
      const reminderLocalByRemote = new Map(
        identities.filter((item) => item.entityType === 'reminderType')
          .map((item) => [item.remoteId, item.localId]),
      );
      const mappedMaintenanceRecordLocalIds = new Set(
        identities.filter((item) => item.entityType === 'maintenanceRecord')
          .map((item) => item.localId),
      );

      for (const snapshot of validSnapshots) {
        const vehicleIdentity = vehicleIdentityByRemote.get(String(snapshot.data.vehicleId));
        if (!vehicleIdentity || vehicleIdentity.remoteDeleted === true) {
          result.skippedUnmapped += 1;
          continue;
        }
        const vehicleId = validLocalId(vehicleIdentity.localId);
        const parentVehicle = await vehiclesTable.get(vehicleId);
        if (!parentVehicle) {
          result.skippedUnmapped += 1;
          continue;
        }
        if ((parentVehicle.userId ?? 'local') !== userId) {
          result.skippedInvalid += 1;
          continue;
        }
        if (parentVehicle.lifecycle === 'deleting') {
          result.skippedUnmapped += 1;
          continue;
        }
        const remoteReminderTypeId = String(snapshot.data.reminderTypeId);
        const mappedReminderTypeId = reminderLocalByRemote.get(remoteReminderTypeId);
        const isBuiltInReminderType = DEFAULT_REMINDER_TYPES.some(
          (type) => String(type.id) === remoteReminderTypeId,
        );
        // Custom reminder types must have a durable local identity. Persisting an
        // opaque remote ID as a local ID would break local filtering and mutations.
        if (!mappedReminderTypeId && !isBuiltInReminderType) {
          result.skippedUnmapped += 1;
          continue;
        }
        const reminderTypeId = mappedReminderTypeId ?? remoteReminderTypeId;

        let identity = await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([userId, 'maintenanceRecord', snapshot.id])
          .first();

        if (!identity && snapshot.data.isDeleted !== true) {
          // Legacy account-owned rows may predate identity-map persistence. Only
          // adopt a unique exact match; ambiguous or unrelated rows are untouched.
          const snapshotDate = asDate(snapshot.data.date, 'date').getTime();
          const snapshotCreatedAt = asDate(snapshot.data.createdAt, 'createdAt').getTime();
          const candidates = (await maintenanceRecordsTable.where('userId').equals(userId).toArray())
            .filter((row) =>
              row.id !== undefined &&
              !mappedMaintenanceRecordLocalIds.has(String(row.id)) &&
              row.vehicleId === vehicleId &&
              row.reminderTypeId === reminderTypeId &&
              row.odometer === snapshot.data.odometer &&
              row.date instanceof Date && row.date.getTime() === snapshotDate &&
              row.createdAt instanceof Date && row.createdAt.getTime() === snapshotCreatedAt,
            );
          if (candidates.length === 1) {
            const candidate = candidates[0];
            const pendingCandidate = await syncOutboxTable
              .where('userId').equals(userId)
              .filter((operation) =>
                operation.entityType === 'maintenanceRecord' &&
                operation.localId === String(candidate.id) &&
                operation.status !== 'acknowledged' && operation.status !== 'superseded',
              )
              .count();
            if (pendingCandidate === 0) {
              const timestamp = new Date(now.getTime());
              await syncIdentityMapTable.add({
                userId, entityType: 'maintenanceRecord', localId: String(candidate.id),
                remoteId: snapshot.id, remoteRevision: readRevision(snapshot.data.revision),
                remoteDeleted: false, createdAt: timestamp, updatedAt: timestamp,
              });
              identity = {
                userId, entityType: 'maintenanceRecord', localId: String(candidate.id),
                remoteId: snapshot.id, remoteRevision: readRevision(snapshot.data.revision),
                remoteDeleted: false, createdAt: timestamp, updatedAt: timestamp,
              };
              mappedMaintenanceRecordLocalIds.add(String(candidate.id));
            } else {
              result.skippedPending += 1;
              continue;
            }
          } else if (candidates.length > 1) {
            result.skippedUnmapped += 1;
            continue;
          }
        }

        if (snapshot.data.isDeleted === true) {
          if (!identity) {
            result.ignoredDeleted += 1;
            continue;
          }
          const tombstoneRevision = readRevision(snapshot.data.revision);
          if (tombstoneRevision < (identity.remoteRevision ?? 0)) {
            result.skippedStale += 1;
            continue;
          }
          const localId = validLocalId(identity.localId);
          const localRecord = await maintenanceRecordsTable.get(localId);
          if (localRecord && (localRecord.userId ?? 'local') !== userId) {
            throw new Error(`Maintenance Record identity ${snapshot.id} points to a row owned by another account.`);
          }
          if (localRecord && tombstoneRevision < (localRecord.syncRevision ?? 0)) {
            result.skippedStale += 1;
            continue;
          }
          const pending = await syncOutboxTable
            .where('userId').equals(userId)
            .filter((operation) =>
              operation.entityType === 'maintenanceRecord' &&
              operation.localId === identity.localId &&
              operation.status !== 'acknowledged' && operation.status !== 'superseded',
            )
            .count();
          if (pending > 0) {
            result.skippedPending += 1;
            continue;
          }
          await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'maintenanceRecord', snapshot.id])
            .modify({
              remoteRevision: tombstoneRevision,
              remoteDeleted: true,
              remoteDeletedSource: 'remote-tombstone',
              updatedAt: new Date(now.getTime()),
            });
          await maintenanceRecordsTable.delete(localId);
          result.ignoredDeleted += 1;
          continue;
        }

        if (!identity) {
          const orphanedIntent = await syncOutboxTable.where('userId').equals(userId)
            .filter((operation) => operation.entityType === 'maintenanceRecord' &&
              operation.remoteId === snapshot.id &&
              operation.status !== 'acknowledged' && operation.status !== 'superseded')
            .first();
          if (orphanedIntent) {
            result.skippedPending += 1;
            continue;
          }
        }

        const localId = identity ? validLocalId(identity.localId) : undefined;
        const pending = localId === undefined ? 0 : await syncOutboxTable
          .where('userId').equals(userId)
          .filter((operation) =>
            operation.entityType === 'maintenanceRecord' &&
            operation.localId === String(localId) &&
            operation.status !== 'acknowledged' && operation.status !== 'superseded',
          )
          .count();
        if (pending > 0) {
          result.skippedPending += 1;
          continue;
        }

        const revision = readRevision(snapshot.data.revision);
        // Remote tombstones are terminal for this document ID. Firestore Rules
        // reject updates after deletion, and unknown-provenance legacy tombstones
        // must remain fail-closed rather than being revived by a higher revision.
        if (identity?.remoteDeleted === true) {
          result.skippedStale += 1;
          continue;
        }
        const existing = localId === undefined ? undefined : await maintenanceRecordsTable.get(localId);
        if (existing && (existing.userId ?? 'local') !== userId) {
          throw new Error(`Maintenance Record identity ${snapshot.id} points to a row owned by another account.`);
        }
        if (existing && revision < (existing.syncRevision ?? 0)) {
          result.skippedStale += 1;
          continue;
        }

        const record: Omit<LocalMaintenanceRecord, 'id'> = {
          userId,
          vehicleId,
          reminderTypeId,
          date: asDate(snapshot.data.date, 'date'),
          odometer: snapshot.data.odometer as number,
          ...(typeof snapshot.data.cost === 'number' ? { cost: snapshot.data.cost } : {}),
          ...(typeof snapshot.data.currency === 'string' ? { currency: snapshot.data.currency } : {}),
          ...(typeof snapshot.data.serviceProviderName === 'string' ? { serviceProviderName: snapshot.data.serviceProviderName } : {}),
          ...(typeof snapshot.data.serviceProviderPhone === 'string' ? { serviceProviderPhone: snapshot.data.serviceProviderPhone } : {}),
          ...(typeof snapshot.data.serviceProviderAddress === 'string' ? { serviceProviderAddress: snapshot.data.serviceProviderAddress } : {}),
          ...(snapshot.data.warrantyUntilDate !== undefined
            ? { warrantyUntilDate: asDate(snapshot.data.warrantyUntilDate, 'warrantyUntilDate') } : {}),
          ...(typeof snapshot.data.warrantyUntilOdometer === 'number'
            ? { warrantyUntilOdometer: snapshot.data.warrantyUntilOdometer } : {}),
          ...(typeof snapshot.data.notes === 'string' ? { notes: snapshot.data.notes } : {}),
          receiptPhotos: mergeReceiptPhotoReferences(
            existing?.receiptPhotos,
            Array.isArray(snapshot.data.receiptPhotos)
              ? snapshot.data.receiptPhotos as LocalMaintenanceRecord['receiptPhotos']
              : undefined,
          ),
          syncRevision: revision,
          createdAt: asDate(snapshot.data.createdAt, 'createdAt'),
        };

        if (localId === undefined) {
          const createdId = await maintenanceRecordsTable.add(record);
          const timestamp = new Date(now.getTime());
          await syncIdentityMapTable.add({
            userId, entityType: 'maintenanceRecord', localId: String(createdId),
            remoteId: snapshot.id, remoteRevision: revision, remoteDeleted: false,
            createdAt: timestamp, updatedAt: timestamp,
          });
          mappedMaintenanceRecordLocalIds.add(String(createdId));
          result.inserted += 1;
        } else if (existing) {
          await maintenanceRecordsTable.update(localId, record);
          result.updated += 1;
        } else {
          await maintenanceRecordsTable.add(record, localId);
          result.inserted += 1;
        }
        if (identity) {
          await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([userId, 'maintenanceRecord', snapshot.id])
            .modify({
              remoteRevision: revision,
              remoteDeleted: false,
              updatedAt: new Date(now.getTime()),
            });
        }
      }
    },
  );

  return result;
}
