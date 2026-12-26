import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import {
  assertVehicleBaseRevision,
  nextVehicleRevision,
  readVehicleRevision,
  VehicleRevisionConflictError,
} from './vehicleRevision';
import { cleanData } from '../utils/cleanData';

export type VehicleOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'baseRevision'
> & {
  entityType: 'vehicle';
  operationType: 'create' | 'update';
};

export interface VehicleMutationAcknowledgement {
  status: 'acknowledged';
  revision: number;
  alreadyApplied: boolean;
}

export class VehicleOutboxOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VehicleOutboxOperationError';
  }
}

function validateOperation(operation: VehicleOutboxOperation): Record<string, unknown> {
  if (!operation.operationId.trim() || operation.operationId.length > 128) {
    throw new VehicleOutboxOperationError('Vehicle operation ID must contain 1–128 characters.');
  }
  if (!operation.userId.trim()) {
    throw new VehicleOutboxOperationError('Vehicle operation requires an authenticated user ID.');
  }
  if (!operation.remoteId.trim()) {
    throw new VehicleOutboxOperationError('Vehicle operation requires its persisted remote ID.');
  }
  if (!operation.payload || typeof operation.payload !== 'object' || Array.isArray(operation.payload)) {
    throw new VehicleOutboxOperationError('Vehicle create/update requires an object payload.');
  }
  if (operation.payload.userId !== operation.userId) {
    throw new VehicleOutboxOperationError('Vehicle payload owner does not match the outbox account.');
  }
  return operation.payload;
}

function assertCreatePayload(payload: Record<string, unknown>): void {
  if (payload.revision !== 1 || payload.lifecycle !== 'active') {
    throw new VehicleOutboxOperationError(
      'Vehicle create payload must start at revision 1 with active lifecycle.',
    );
  }
  if (
    'deleteOperationId' in payload ||
    'deleteRequestedAt' in payload ||
    'createOperationId' in payload ||
    'lastMutationOperationId' in payload ||
    'lastMutationRevision' in payload
  ) {
    throw new VehicleOutboxOperationError('Vehicle create payload contains reserved sync metadata.');
  }
}

function assertUpdatePayload(payload: Record<string, unknown>): void {
  const reserved = [
    'revision',
    'lifecycle',
    'deleteOperationId',
    'deleteRequestedAt',
    'createOperationId',
    'lastMutationOperationId',
    'lastMutationRevision',
  ];
  if (reserved.some((key) => key in payload)) {
    throw new VehicleOutboxOperationError('Vehicle update payload contains reserved sync metadata.');
  }
}

/**
 * Delivers only Vehicle create/update intents. It does not claim outbox rows,
 * retry requests, or start a replay loop; callers must hold a valid lease.
 *
 * createOperationId is immutable and proves a deterministic create was applied.
 * lastMutationOperationId fences update retries at the expected revision.
 */
export async function deliverVehicleMutation(
  firestore: Firestore,
  operation: VehicleOutboxOperation,
): Promise<VehicleMutationAcknowledgement> {
  if (operation.entityType !== 'vehicle') {
    throw new VehicleOutboxOperationError('Vehicle adapter received a non-Vehicle operation.');
  }
  const payload = validateOperation(operation);
  const vehicleRef = doc(firestore, 'vehicles', operation.remoteId);

  if (operation.operationType === 'create') {
    assertCreatePayload(payload);
    return runTransaction(firestore, async (transaction) => {
      const snapshot = await transaction.get(vehicleRef);
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId !== operation.userId) {
          throw new VehicleOutboxOperationError('Remote Vehicle belongs to another account.');
        }
        if (existing.createOperationId === operation.operationId) {
          return {
            status: 'acknowledged',
            revision: 1,
            alreadyApplied: true,
          };
        }
        throw new VehicleOutboxOperationError(
          'Remote Vehicle ID already exists without this operation’s create receipt.',
        );
      }

      transaction.set(
        vehicleRef,
        cleanData({
          ...payload,
          createOperationId: operation.operationId,
          lastMutationOperationId: operation.operationId,
          lastMutationRevision: 1,
        }),
      );
      return { status: 'acknowledged', revision: 1, alreadyApplied: false };
    });
  }

  assertUpdatePayload(payload);
  const baseRevision = operation.baseRevision;
  if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision < 0) {
    throw new VehicleOutboxOperationError('Vehicle update requires a valid base revision.');
  }

  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(vehicleRef);
    if (!snapshot.exists()) {
      throw new VehicleOutboxOperationError('Remote Vehicle does not exist; update cannot create it.');
    }

    const existing = snapshot.data();
    if (existing.userId !== operation.userId) {
      throw new VehicleOutboxOperationError('Remote Vehicle belongs to another account.');
    }
    if ((existing.lifecycle ?? 'active') !== 'active') {
      throw new VehicleOutboxOperationError('Remote Vehicle is not active; update is blocked.');
    }

    const currentRevision = readVehicleRevision(existing.revision);
    if (
      existing.lastMutationOperationId === operation.operationId &&
      existing.lastMutationRevision === baseRevision + 1 &&
      currentRevision >= baseRevision + 1
    ) {
      return {
        status: 'acknowledged',
        revision: baseRevision + 1,
        alreadyApplied: true,
      };
    }

    assertVehicleBaseRevision(baseRevision, currentRevision);
    const revision = nextVehicleRevision(currentRevision);
    transaction.update(
      vehicleRef,
      cleanData({
        ...payload,
        revision,
        lastMutationOperationId: operation.operationId,
        lastMutationRevision: revision,
      }),
    );
    return { status: 'acknowledged', revision, alreadyApplied: false };
  });
}

export { VehicleRevisionConflictError };
