import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore, Transaction } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type PartOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'createdAt' | 'baseRevision'
> & {
  entityType: 'part';
  operationType: 'create' | 'update' | 'delete';
};

export class PartOutboxOperationError extends Error {
  constructor(message: string, public readonly kind: 'permanent' | 'conflict' = 'permanent') {
    super(message);
    this.name = 'PartOutboxOperationError';
  }
}

type Payload = Record<string, unknown>;

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new PartOutboxOperationError('Remote Part revision is invalid.', 'conflict');
  }
  return value;
}

function nextRevision(revision: number): number {
  if (revision >= Number.MAX_SAFE_INTEGER) {
    throw new PartOutboxOperationError('Part revision cannot be incremented safely.');
  }
  return revision + 1;
}

function validateBaseRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new PartOutboxOperationError('Part mutation requires a valid base revision.');
  }
  return value;
}

function validatePayload(payload: unknown, operation: PartOutboxOperation): Payload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PartOutboxOperationError('Part operation requires an object payload.');
  }
  const data = payload as Payload;
  if (data.vehicleId !== undefined &&
      (typeof data.vehicleId !== 'string' || !data.vehicleId.trim())) {
    throw new PartOutboxOperationError('Part Vehicle reference must be a non-empty remote ID.');
  }
  if (operation.operationType === 'delete') return data;
  if (data.userId !== operation.userId) {
    throw new PartOutboxOperationError('Part payload owner does not match the account.');
  }

  if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 256) {
    throw new PartOutboxOperationError('Part name must contain 1–256 characters.');
  }
  if (typeof data.quantity !== 'number' || !Number.isFinite(data.quantity) || data.quantity < 0) {
    throw new PartOutboxOperationError('Part quantity must be non-negative and finite.');
  }
  if (data.minQuantity !== undefined &&
      (typeof data.minQuantity !== 'number' || !Number.isFinite(data.minQuantity) || data.minQuantity < 0)) {
    throw new PartOutboxOperationError('Part minimum quantity must be non-negative and finite.');
  }
  if (data.cost !== undefined &&
      (typeof data.cost !== 'number' || !Number.isFinite(data.cost) || data.cost < 0)) {
    throw new PartOutboxOperationError('Part cost must be non-negative and finite.');
  }
  if (data.partNumber !== undefined && typeof data.partNumber !== 'string') {
    throw new PartOutboxOperationError('Part number must be a string.');
  }
  if (data.notes !== undefined && typeof data.notes !== 'string') {
    throw new PartOutboxOperationError('Part notes must be a string.');
  }
  for (const field of ['createdAt', 'updatedAt']) {
    const value = data[field];
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new PartOutboxOperationError(`Part ${field} must be a valid date.`);
    }
  }
  if (data.purchaseDate !== undefined &&
      (!(data.purchaseDate instanceof Date) || !Number.isFinite(data.purchaseDate.getTime()))) {
    throw new PartOutboxOperationError('Part purchaseDate must be a valid date.');
  }
  const reserved = ['revision', 'isDeleted', 'createOperationId',
    'lastMutationOperationId', 'lastMutationRevision'];
  if (reserved.some((field) => field in data)) {
    throw new PartOutboxOperationError('Part payload contains reserved sync metadata.');
  }
  return data;
}

async function readParentLifecycle(
  transaction: Transaction,
  firestore: Firestore,
  operation: PartOutboxOperation,
  vehicleId?: string,
): Promise<'userWide' | 'active' | 'deleting'> {
  if (!vehicleId) return 'userWide';
  const snapshot = await transaction.get(doc(firestore, 'vehicles', vehicleId));
  if (!snapshot.exists()) {
    throw new PartOutboxOperationError('Part parent Vehicle is missing.', 'conflict');
  }
  const parent = snapshot.data();
  if (parent.userId !== operation.userId) {
    throw new PartOutboxOperationError('Part parent Vehicle belongs to another account.', 'conflict');
  }
  const lifecycle = parent.lifecycle ?? 'active';
  if (lifecycle !== 'active' && lifecycle !== 'deleting') {
    throw new PartOutboxOperationError('Part parent Vehicle has an invalid lifecycle.', 'conflict');
  }
  return lifecycle;
}

function validateOperation(operation: PartOutboxOperation): Payload {
  if (operation.entityType !== 'part' ||
      !['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new PartOutboxOperationError('Part adapter received an unsupported operation.');
  }
  if (typeof operation.operationId !== 'string' ||
      !operation.operationId.trim() || operation.operationId.length > 128) {
    throw new PartOutboxOperationError('Part operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new PartOutboxOperationError('Part operation requires an account ID.');
  }
  if (typeof operation.remoteId !== 'string' ||
      !operation.remoteId.trim() || operation.remoteId.length > 128) {
    throw new PartOutboxOperationError('Part operation requires a persisted remote ID.');
  }
  if (!(operation.createdAt instanceof Date) || !Number.isFinite(operation.createdAt.getTime())) {
    throw new PartOutboxOperationError('Part operation requires a valid createdAt date.');
  }
  const payload = validatePayload(operation.payload, operation);
  if (operation.operationType !== 'create') validateBaseRevision(operation.baseRevision);
  return payload;
}

/** Revision-checked, receipt-backed Part mutations. Quantity updates are absolute targets, never increments. */
export async function deliverPartMutation(
  firestore: Firestore,
  operation: PartOutboxOperation,
): Promise<{ revision: number; alreadyApplied: boolean }> {
  const payload = validateOperation(operation);
  const reference = doc(firestore, 'parts', operation.remoteId);

  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);

    if (operation.operationType === 'create') {
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId === operation.userId &&
            existing.createOperationId === operation.operationId &&
            existing.vehicleId === payload.vehicleId) {
          return { revision: 1, alreadyApplied: true };
        }
        throw new PartOutboxOperationError('Remote Part ID exists without this create receipt.', 'conflict');
      }
      const lifecycle = await readParentLifecycle(
        transaction, firestore, operation, payload.vehicleId as string | undefined,
      );
      if (lifecycle === 'deleting') {
        throw new PartOutboxOperationError('Cannot create a Part while its Vehicle is deleting.', 'conflict');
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

    const baseRevision = validateBaseRevision(operation.baseRevision);
    if (!snapshot.exists()) {
      if (operation.operationType === 'delete' && payload.vehicleId) {
        const lifecycle = await readParentLifecycle(
          transaction, firestore, operation, payload.vehicleId as string,
        );
        // The parent cascade removed the child; no child revision was committed.
        if (lifecycle === 'deleting') return { revision: baseRevision, alreadyApplied: true };
      }
      throw new PartOutboxOperationError('Remote Part is missing; refusing an unproven mutation.', 'conflict');
    }

    const existing = snapshot.data();
    if (existing.userId !== operation.userId) {
      throw new PartOutboxOperationError('Remote Part belongs to another account.', 'conflict');
    }
    if (existing.vehicleId !== payload.vehicleId) {
      throw new PartOutboxOperationError('Part Vehicle reference is immutable.', 'conflict');
    }

    const currentRevision = readRevision(existing.revision);
    if (existing.lastMutationOperationId === operation.operationId &&
        existing.lastMutationRevision === currentRevision) {
      return { revision: currentRevision, alreadyApplied: true };
    }

    const lifecycle = await readParentLifecycle(
      transaction, firestore, operation, existing.vehicleId as string | undefined,
    );
    if (operation.operationType === 'delete') {
      // A parent deletion reservation owns the physical child drain; an already
      // tombstoned Part is also a proven deleted state regardless of this operation ID.
      if (lifecycle === 'deleting' || existing.isDeleted === true) {
        return { revision: currentRevision, alreadyApplied: true };
      }
      if (currentRevision !== baseRevision) {
        throw new PartOutboxOperationError(
          `Part revision conflict: expected ${baseRevision}, found ${currentRevision}.`,
          'conflict',
        );
      }
      const revision = nextRevision(currentRevision);
      transaction.update(reference, cleanData({
        isDeleted: true,
        revision,
        updatedAt: operation.createdAt,
        lastMutationOperationId: operation.operationId,
        lastMutationRevision: revision,
      }));
      return { revision, alreadyApplied: false };
    }

    if (existing.isDeleted === true) {
      throw new PartOutboxOperationError('Deleted Parts cannot be updated.', 'conflict');
    }
    if (currentRevision !== baseRevision) {
      throw new PartOutboxOperationError(
        `Part revision conflict: expected ${baseRevision}, found ${currentRevision}.`,
        'conflict',
      );
    }
    if (lifecycle === 'deleting') {
      throw new PartOutboxOperationError('Cannot update a Part while its Vehicle is deleting.', 'conflict');
    }
    const revision = nextRevision(currentRevision);
    transaction.update(reference, cleanData({
      ...payload,
      revision,
      createOperationId: existing.createOperationId,
      lastMutationOperationId: operation.operationId,
      lastMutationRevision: revision,
      isDeleted: false,
    }));
    return { revision, alreadyApplied: false };
  });
}
