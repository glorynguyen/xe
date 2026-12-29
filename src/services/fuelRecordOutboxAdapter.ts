import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore, Transaction } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type FuelRecordOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'createdAt'
> & {
  entityType: 'fuelRecord';
  operationType: 'create' | 'delete';
};

export type FuelRecordFailureKind = 'permanent' | 'conflict';

export class FuelRecordOutboxOperationError extends Error {
  constructor(message: string, public readonly kind: FuelRecordFailureKind = 'permanent') {
    super(message);
    this.name = 'FuelRecordOutboxOperationError';
  }
}

type Payload = Record<string, unknown>;

function validateOperation(operation: FuelRecordOutboxOperation): Payload {
  if (operation.entityType !== 'fuelRecord' ||
      !['create', 'delete'].includes(operation.operationType)) {
    throw new FuelRecordOutboxOperationError('Fuel Record adapter received an unsupported operation.');
  }
  if (typeof operation.operationId !== 'string' ||
      !operation.operationId.trim() || operation.operationId.length > 128) {
    throw new FuelRecordOutboxOperationError('Fuel Record operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new FuelRecordOutboxOperationError('Fuel Record operation requires an account ID.');
  }
  if (typeof operation.remoteId !== 'string' ||
      !operation.remoteId.trim() || operation.remoteId.length > 128) {
    throw new FuelRecordOutboxOperationError('Fuel Record operation requires a persisted remote ID.');
  }
  if (!(operation.createdAt instanceof Date) || !Number.isFinite(operation.createdAt.getTime())) {
    throw new FuelRecordOutboxOperationError('Fuel Record operation requires a valid createdAt date.');
  }
  if (!operation.payload || typeof operation.payload !== 'object' || Array.isArray(operation.payload)) {
    throw new FuelRecordOutboxOperationError('Fuel Record operation requires an object payload.');
  }
  const payload = operation.payload as Payload;
  if (typeof payload.vehicleId !== 'string' || !payload.vehicleId.trim()) {
    throw new FuelRecordOutboxOperationError('Fuel Record operation requires a remote Vehicle ID.');
  }

  if (operation.operationType === 'create') {
    if (payload.userId !== operation.userId) {
      throw new FuelRecordOutboxOperationError('Fuel Record payload owner does not match the account.');
    }
    const date = payload.date;
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
      throw new FuelRecordOutboxOperationError('Fuel Record date must be valid.');
    }
    if (!(payload.createdAt instanceof Date) || !Number.isFinite(payload.createdAt.getTime())) {
      throw new FuelRecordOutboxOperationError('Fuel Record createdAt must be valid.');
    }
    if (typeof payload.odometer !== 'number' || !Number.isSafeInteger(payload.odometer) ||
        payload.odometer < 0 || payload.odometer > 10_000_000) {
      throw new FuelRecordOutboxOperationError('Fuel Record odometer is invalid.');
    }
    if (typeof payload.liters !== 'number' || !Number.isFinite(payload.liters) ||
        payload.liters <= 0 || payload.liters > 10_000) {
      throw new FuelRecordOutboxOperationError('Fuel Record liters must be positive and finite.');
    }
    if (payload.totalCost !== undefined &&
        (typeof payload.totalCost !== 'number' || !Number.isFinite(payload.totalCost) ||
         payload.totalCost < 0)) {
      throw new FuelRecordOutboxOperationError('Fuel Record totalCost must be non-negative and finite.');
    }
    if (typeof payload.fullTank !== 'boolean') {
      throw new FuelRecordOutboxOperationError('Fuel Record fullTank must be boolean.');
    }
    if (payload.notes !== undefined && typeof payload.notes !== 'string') {
      throw new FuelRecordOutboxOperationError('Fuel Record notes must be a string.');
    }
    const reserved = ['revision', 'isDeleted', 'createOperationId',
      'lastMutationOperationId', 'lastMutationRevision'];
    if (reserved.some((field) => field in payload)) {
      throw new FuelRecordOutboxOperationError('Fuel Record payload contains reserved sync metadata.');
    }
  }
  return payload;
}

async function readParentLifecycle(
  transaction: Transaction,
  firestore: Firestore,
  operation: FuelRecordOutboxOperation,
  vehicleId: string,
): Promise<'active' | 'deleting'> {
  const snapshot = await transaction.get(doc(firestore, 'vehicles', vehicleId));
  if (!snapshot.exists()) {
    throw new FuelRecordOutboxOperationError('Fuel Record parent Vehicle is missing.', 'conflict');
  }
  const parent = snapshot.data();
  if (parent.userId !== operation.userId) {
    throw new FuelRecordOutboxOperationError('Fuel Record parent belongs to another account.', 'conflict');
  }
  const lifecycle = parent.lifecycle ?? 'active';
  if (lifecycle !== 'active' && lifecycle !== 'deleting') {
    throw new FuelRecordOutboxOperationError('Fuel Record parent has an invalid lifecycle.', 'conflict');
  }
  return lifecycle;
}

function nextRevision(revision: number): number {
  if (revision >= Number.MAX_SAFE_INTEGER) {
    throw new FuelRecordOutboxOperationError('Fuel Record revision cannot be incremented safely.');
  }
  return revision + 1;
}

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new FuelRecordOutboxOperationError('Remote Fuel Record revision is invalid.', 'conflict');
  }
  return value;
}

/** Delivers durable Fuel Record creates and tombstone deletes under the account worker lease. */
export async function deliverFuelRecordMutation(
  firestore: Firestore,
  operation: FuelRecordOutboxOperation,
): Promise<{ revision?: number; alreadyApplied: boolean }> {
  const payload = validateOperation(operation);
  const reference = doc(firestore, 'fuelRecords', operation.remoteId);

  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);

    if (operation.operationType === 'create') {
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId === operation.userId &&
            existing.vehicleId === payload.vehicleId &&
            existing.createOperationId === operation.operationId) {
          return { revision: 1, alreadyApplied: true };
        }
        throw new FuelRecordOutboxOperationError(
          'Remote Fuel Record ID exists without this operation receipt.',
          'conflict',
        );
      }

      const lifecycle = await readParentLifecycle(
        transaction, firestore, operation, payload.vehicleId as string,
      );
      if (lifecycle !== 'active') {
        throw new FuelRecordOutboxOperationError(
          'Cannot create a Fuel Record while its Vehicle is deleting.',
          'conflict',
        );
      }

      transaction.set(reference, cleanData({
        ...payload,
        revision: 1,
        createOperationId: operation.operationId,
        lastMutationOperationId: operation.operationId,
        lastMutationRevision: 1,
        isDeleted: false,
      }));
      return { revision: 1, alreadyApplied: false };
    }

    if (!snapshot.exists()) {
      const lifecycle = await readParentLifecycle(
        transaction, firestore, operation, payload.vehicleId as string,
      );
      if (lifecycle === 'deleting') return { alreadyApplied: true };
      throw new FuelRecordOutboxOperationError(
        'Remote Fuel Record is missing; refusing to acknowledge an unproven delete.',
        'conflict',
      );
    }

    const existing = snapshot.data();
    if (existing.userId !== operation.userId ||
        existing.vehicleId !== payload.vehicleId) {
      throw new FuelRecordOutboxOperationError(
        'Remote Fuel Record owner or Vehicle reference does not match.',
        'conflict',
      );
    }
    if (existing.lastMutationOperationId === operation.operationId) {
      return { revision: readRevision(existing.revision), alreadyApplied: true };
    }

    const lifecycle = await readParentLifecycle(
      transaction, firestore, operation, payload.vehicleId as string,
    );
    if (lifecycle === 'deleting') return { alreadyApplied: true };
    if (existing.isDeleted === true) {
      throw new FuelRecordOutboxOperationError('Deleted Fuel Records cannot be deleted again.', 'conflict');
    }

    const revision = nextRevision(readRevision(existing.revision));
    transaction.update(reference, cleanData({
      isDeleted: true,
      revision,
      updatedAt: operation.createdAt,
      lastMutationOperationId: operation.operationId,
      lastMutationRevision: revision,
    }));
    return { revision, alreadyApplied: false };
  });
}
