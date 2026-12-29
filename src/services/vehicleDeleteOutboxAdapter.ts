import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import {
  assertVehicleBaseRevision,
  nextVehicleRevision,
  readVehicleRevision,
  VehicleRevisionConflictError,
} from './vehicleRevision';

const DELETE_BATCH_SIZE = 450;
const DELETE_CHILD_COLLECTIONS = [
  'oilChanges',
  'maintenanceRecords',
  'reminderTypes',
  'inspectionChecklistStates',
  'inspectionLogs',
  'vehicleDocuments',
  'fuelRecords',
  'parts',
] as const;

export type VehicleDeleteOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'baseRevision'
> & {
  entityType: 'vehicle';
  operationType: 'delete';
};

export interface VehicleDeleteAcknowledgement {
  status: 'acknowledged';
  revision: number;
  alreadyApplied: boolean;
}

export class VehicleDeleteOutboxOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VehicleDeleteOutboxOperationError';
  }
}

function validateDeleteOperation(operation: VehicleDeleteOutboxOperation): number {
  if (operation.entityType !== 'vehicle' || operation.operationType !== 'delete') {
    throw new VehicleDeleteOutboxOperationError('Vehicle delete adapter received an unsupported operation.');
  }
  if (
    typeof operation.operationId !== 'string' ||
    !operation.operationId.trim() ||
    operation.operationId.length > 128
  ) {
    throw new VehicleDeleteOutboxOperationError('Vehicle delete operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new VehicleDeleteOutboxOperationError('Vehicle delete requires an authenticated account ID.');
  }
  if (typeof operation.remoteId !== 'string' || !operation.remoteId.trim()) {
    throw new VehicleDeleteOutboxOperationError('Vehicle delete requires its persisted remote ID.');
  }
  if (operation.payload !== null) {
    throw new VehicleDeleteOutboxOperationError('Vehicle delete payload must be null.');
  }
  const baseRevision = operation.baseRevision;
  if (
    typeof baseRevision !== 'number' ||
    !Number.isSafeInteger(baseRevision) ||
    baseRevision < 0
  ) {
    throw new VehicleDeleteOutboxOperationError('Vehicle delete requires a valid persisted base revision.');
  }
  return baseRevision;
}

function getVehicleIdValues(remoteId: string): Array<string | number> {
  const values: Array<string | number> = [remoteId];
  const numericId = Number(remoteId);
  if (
    Number.isSafeInteger(numericId) &&
    numericId >= 0 &&
    String(numericId) === remoteId
  ) {
    values.push(numericId);
  }
  return values;
}

async function drainVehicleChildren(
  firestore: Firestore,
  userId: string,
  remoteId: string,
): Promise<void> {
  const vehicleIdValues = getVehicleIdValues(remoteId);

  for (const collectionName of DELETE_CHILD_COLLECTIONS) {
    while (true) {
      const snapshots = await Promise.all(
        vehicleIdValues.map((vehicleId) =>
          getDocs(
            query(
              collection(firestore, collectionName),
              where('userId', '==', userId),
              where('vehicleId', '==', vehicleId),
              limit(DELETE_BATCH_SIZE),
            ),
          ),
        ),
      );

      const documentsById = new Map<
        string,
        (typeof snapshots)[number]['docs'][number]
      >();
      snapshots.forEach((snapshot) =>
        snapshot.docs.forEach((item) => documentsById.set(item.id, item)),
      );
      const childDocuments = Array.from(documentsById.values());
      if (childDocuments.length === 0) break;

      for (let offset = 0; offset < childDocuments.length; offset += DELETE_BATCH_SIZE) {
        const batch = writeBatch(firestore);
        childDocuments
          .slice(offset, offset + DELETE_BATCH_SIZE)
          .forEach((item) => batch.delete(item.ref));
        await batch.commit();
      }
    }
  }
}

/**
 * Replays the persisted Vehicle delete intent. The outbox operation ID is the
 * tombstone's durable recovery key; this adapter never creates a replacement ID.
 * It only acknowledges after every owner-scoped child query is empty.
 */
export async function deliverVehicleDelete(
  firestore: Firestore,
  operation: VehicleDeleteOutboxOperation,
): Promise<VehicleDeleteAcknowledgement> {
  const baseRevision = validateDeleteOperation(operation);
  const vehicleRef = doc(firestore, 'vehicles', operation.remoteId);

  const reservation = await runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(vehicleRef);
    if (!snapshot.exists()) {
      throw new VehicleDeleteOutboxOperationError(
        'Remote Vehicle is missing; refusing to acknowledge an unproven delete.',
      );
    }

    const vehicle = snapshot.data();
    if (vehicle.userId !== operation.userId) {
      throw new VehicleDeleteOutboxOperationError(
        'Remote Vehicle belongs to another account; delete is blocked.',
      );
    }

    const lifecycle = vehicle.lifecycle ?? 'active';
    const currentRevision = readVehicleRevision(vehicle.revision);

    if (lifecycle === 'deleting') {
      // A different device may have reserved deletion first. The owner check
      // above proves this is the same account's Vehicle; continue draining its
      // children and acknowledge this duplicate delete instead of retrying a
      // new tombstone write against a parent that is no longer active.
      return { revision: currentRevision, alreadyApplied: true };
    }

    if (lifecycle !== 'active') {
      throw new VehicleDeleteOutboxOperationError(
        `Remote Vehicle has unsupported lifecycle state: ${String(lifecycle)}.`,
      );
    }
    if (
      vehicle.deleteOperationId !== undefined ||
      vehicle.deleteRequestedAt !== undefined
    ) {
      throw new VehicleDeleteOutboxOperationError(
        'Active Vehicle contains stale deletion metadata; refusing to overwrite it.',
      );
    }

    assertVehicleBaseRevision(baseRevision, currentRevision);
    const revision = nextVehicleRevision(currentRevision);
    transaction.update(vehicleRef, {
      lifecycle: 'deleting',
      deleteOperationId: operation.operationId,
      deleteRequestedAt: serverTimestamp(),
      revision,
    });
    return { revision, alreadyApplied: false };
  });

  await drainVehicleChildren(firestore, operation.userId, operation.remoteId);

  return {
    status: 'acknowledged',
    revision: reservation.revision,
    alreadyApplied: reservation.alreadyApplied,
  };
}

export { VehicleRevisionConflictError };
