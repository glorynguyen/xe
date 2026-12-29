import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore, Transaction } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type VehicleDocumentOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'createdAt' | 'baseRevision'
> & {
  entityType: 'vehicleDocument';
  operationType: 'create' | 'update' | 'delete';
};

export interface VehicleDocumentMutationAcknowledgement {
  status: 'acknowledged';
  revision: number;
  alreadyApplied: boolean;
}

export type VehicleDocumentOutboxFailureKind = 'retryable' | 'ambiguous' | 'permanent' | 'conflict';

export class VehicleDocumentOutboxOperationError extends Error {
  constructor(
    message: string,
    public readonly kind: VehicleDocumentOutboxFailureKind = 'permanent',
  ) {
    super(message);
    this.name = 'VehicleDocumentOutboxOperationError';
  }
}

type Payload = Record<string, unknown>;

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new VehicleDocumentOutboxOperationError('Remote Vehicle Document revision is invalid.', 'conflict');
  }
  return value;
}

function nextRevision(value: number): number {
  if (value >= Number.MAX_SAFE_INTEGER) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document revision cannot be incremented safely.', 'conflict');
  }
  return value + 1;
}

function validateOperation(operation: VehicleDocumentOutboxOperation): Payload {
  if (operation.entityType !== 'vehicleDocument') {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document adapter received an unsupported entity type.');
  }
  if (!['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document adapter received an unsupported operation type.');
  }
  if (
    typeof operation.operationId !== 'string' ||
    !operation.operationId.trim() ||
    operation.operationId.length > 128
  ) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document operation requires an authenticated account ID.');
  }
  if (
    typeof operation.remoteId !== 'string' ||
    !operation.remoteId.trim() ||
    operation.remoteId.length > 128
  ) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document operation requires its persisted remote ID.');
  }
  if (!isValidDate(operation.createdAt)) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document operation requires a valid createdAt date.');
  }
  if (!operation.payload || typeof operation.payload !== 'object' || Array.isArray(operation.payload)) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document operation requires an object payload.');
  }

  const payload = operation.payload as Payload;
  if (operation.operationType !== 'create' &&
      (!Number.isSafeInteger(operation.baseRevision) || (operation.baseRevision ?? -1) < 0)) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document mutation requires a valid base revision.');
  }
  if (typeof payload.vehicleId !== 'string' || !payload.vehicleId.trim()) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document operation requires its persisted remote Vehicle ID.');
  }

  if (operation.operationType !== 'delete') {
    if (payload.userId !== operation.userId) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document payload owner does not match the outbox account.');
    }
    if (typeof payload.type !== 'string' || !payload.type.trim()) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document payload requires a document type.');
    }
    if (typeof payload.title !== 'string' || !payload.title.trim()) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document payload requires a non-empty title.');
    }
    if (!isValidDate(payload.expiryDate) || !isValidDate(payload.createdAt) || !isValidDate(payload.updatedAt)) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document payload requires valid expiryDate, createdAt, and updatedAt values.');
    }
    if (payload.issueDate !== undefined && !isValidDate(payload.issueDate)) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document issueDate must be a valid date.');
    }
    if (payload.cost !== undefined &&
      (typeof payload.cost !== 'number' || !Number.isFinite(payload.cost) || payload.cost < 0)) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document cost must be a non-negative finite number.');
    }
    if (payload.receiptPhotos !== undefined && !Array.isArray(payload.receiptPhotos)) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document receipt photo references must be an array.');
    }
    const reserved = ['revision', 'lastMutationRevision', 'isDeleted', 'createOperationId', 'lastMutationOperationId'];
    if (reserved.some((field) => field in payload)) {
      throw new VehicleDocumentOutboxOperationError('Vehicle Document payload contains reserved sync metadata.');
    }
  }
  return payload;
}

async function readVehicleParent(
  transaction: Transaction,
  firestore: Firestore,
  operation: VehicleDocumentOutboxOperation,
  vehicleId: string,
): Promise<'active' | 'deleting'> {
  const snapshot = await transaction.get(doc(firestore, 'vehicles', vehicleId));
  if (!snapshot.exists()) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document parent Vehicle is missing.', 'conflict');
  }
  const vehicle = snapshot.data();
  if (vehicle.userId !== operation.userId) {
    throw new VehicleDocumentOutboxOperationError('Vehicle Document parent belongs to another account.', 'conflict');
  }
  const lifecycle = vehicle.lifecycle ?? 'active';
  if (lifecycle !== 'active' && lifecycle !== 'deleting') {
    throw new VehicleDocumentOutboxOperationError(
      `Vehicle Document parent has an unsupported lifecycle: ${String(lifecycle)}.`,
      'conflict',
    );
  }
  return lifecycle;
}

function assertRemoteOwnerAndParent(existing: Payload, operation: VehicleDocumentOutboxOperation, payload: Payload): void {
  if (existing.userId !== operation.userId) {
    throw new VehicleDocumentOutboxOperationError('Remote Vehicle Document belongs to another account.', 'conflict');
  }
  if (existing.vehicleId !== payload.vehicleId) {
    throw new VehicleDocumentOutboxOperationError('Remote Vehicle Document has a different immutable Vehicle parent.', 'conflict');
  }
}

function classifyFirestoreError(error: unknown): VehicleDocumentOutboxOperationError {
  if (error instanceof VehicleDocumentOutboxOperationError) return error;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const retryable = code.endsWith('aborted');
  const ambiguous = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal']
    .some((candidate) => code.endsWith(candidate));
  return new VehicleDocumentOutboxOperationError(
    error instanceof Error ? error.message : 'Vehicle Document remote mutation failed.',
    retryable ? 'retryable' : ambiguous ? 'ambiguous' : 'permanent',
  );
}

/**
 * Delivers a persisted Vehicle Document intent. The caller must already own
 * the outbox lease and satisfy account/dependency eligibility. This adapter
 * never claims rows, retries requests, or starts a replay loop.
 *
 * Deletes are retained as soft tombstones so an exact retry has a durable
 * receipt. The parent Vehicle cascade may physically remove the child after
 * the parent enters its deleting lifecycle.
 */
export async function deliverVehicleDocumentMutation(
  firestore: Firestore,
  operation: VehicleDocumentOutboxOperation,
): Promise<VehicleDocumentMutationAcknowledgement> {
  const payload = validateOperation(operation);
  const reference = doc(firestore, 'vehicleDocuments', operation.remoteId);

  try {
    return await runTransaction(firestore, async (transaction) => {
      const snapshot = await transaction.get(reference);

      if (operation.operationType === 'create') {
        if (snapshot.exists()) {
          const existing = snapshot.data();
          if (
            existing.userId === operation.userId &&
            existing.vehicleId === payload.vehicleId &&
            existing.createOperationId === operation.operationId
          ) {
            return { status: 'acknowledged', revision: readRevision(existing.revision), alreadyApplied: true };
          }
          throw new VehicleDocumentOutboxOperationError(
            'Remote Vehicle Document ID already exists without this operation’s create receipt.',
            'conflict',
          );
        }

        const lifecycle = await readVehicleParent(
          transaction,
          firestore,
          operation,
          payload.vehicleId as string,
        );
        if (lifecycle !== 'active') {
          throw new VehicleDocumentOutboxOperationError('Cannot create a Vehicle Document while its parent is deleting.', 'conflict');
        }
        transaction.set(reference, cleanData({
          ...payload,
          revision: 1,
          createOperationId: operation.operationId,
          lastMutationOperationId: operation.operationId,
          lastMutationRevision: 1,
          isDeleted: false,
        }));
        return { status: 'acknowledged', revision: 1, alreadyApplied: false };
      }

      if (!snapshot.exists()) {
        if (operation.operationType === 'delete') {
          const lifecycle = await readVehicleParent(
            transaction,
            firestore,
            operation,
            payload.vehicleId as string,
          );
          if (lifecycle === 'deleting') {
            // Parent cascade owns child cleanup once deletion is reserved.
            return {
              status: 'acknowledged',
              revision: operation.baseRevision as number,
              alreadyApplied: true,
            };
          }
        }
        throw new VehicleDocumentOutboxOperationError(
          'Remote Vehicle Document is missing; refusing to acknowledge an unproven update/delete.',
          'conflict',
        );
      }

      const existing = snapshot.data();
      assertRemoteOwnerAndParent(existing, operation, payload);
      const currentRevision = readRevision(existing.revision);
      if (existing.lastMutationOperationId === operation.operationId &&
          existing.lastMutationRevision === currentRevision) {
        return { status: 'acknowledged', revision: currentRevision, alreadyApplied: true };
      }
      const expectedRevision = operation.baseRevision as number;
      if (currentRevision !== expectedRevision) {
        throw new VehicleDocumentOutboxOperationError(
          `Vehicle Document revision conflict: expected ${expectedRevision}, found ${currentRevision}.`,
          'conflict',
        );
      }

      const lifecycle = await readVehicleParent(
        transaction,
        firestore,
        operation,
        payload.vehicleId as string,
      );
      if (lifecycle === 'deleting') {
        // Never race the parent cascade or create/update a child after reservation.
        if (operation.operationType === 'delete') {
          return { status: 'acknowledged', revision: currentRevision, alreadyApplied: true };
        }
        throw new VehicleDocumentOutboxOperationError(
          'Cannot update a Vehicle Document while its parent is deleting.',
          'conflict',
        );
      }

      if (existing.isDeleted === true) {
        throw new VehicleDocumentOutboxOperationError('Deleted Vehicle Documents cannot be updated.', 'conflict');
      }

      if (operation.operationType === 'update') {
        const updates: Payload = { ...payload };
        delete updates.userId;
        delete updates.vehicleId;
        delete updates.createdAt;
        const revision = nextRevision(currentRevision);
        transaction.update(reference, cleanData({
          ...updates,
          updatedAt: operation.createdAt,
          revision,
          lastMutationOperationId: operation.operationId,
          lastMutationRevision: revision,
        }));
        return { status: 'acknowledged', revision, alreadyApplied: false };
      }

      const revision = nextRevision(currentRevision);
      transaction.update(reference, {
        isDeleted: true,
        updatedAt: operation.createdAt,
        revision,
        lastMutationOperationId: operation.operationId,
        lastMutationRevision: revision,
      });
      return { status: 'acknowledged', revision, alreadyApplied: false };
    });
  } catch (error) {
    throw classifyFirestoreError(error);
  }
}
