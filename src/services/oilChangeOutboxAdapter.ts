import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore, Transaction } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type OilChangeOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'createdAt' | 'baseRevision'
> & {
  entityType: 'oilChange';
  operationType: 'create' | 'update' | 'delete';
};

export class OilChangeOutboxOperationError extends Error {
  constructor(message: string, public readonly kind: 'permanent' | 'conflict' = 'permanent') {
    super(message);
    this.name = 'OilChangeOutboxOperationError';
  }
}

type Payload = Record<string, unknown>;

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new OilChangeOutboxOperationError('Remote legacy Oil Change revision is invalid.', 'conflict');
  }
  return value;
}

function nextRevision(value: number): number {
  if (value >= Number.MAX_SAFE_INTEGER) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change revision cannot be incremented safely.');
  }
  return value + 1;
}

function baseRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change mutation requires a valid base revision.');
  }
  return value;
}

function validatePayload(operation: OilChangeOutboxOperation): Payload {
  const payload = operation.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change operation requires an object payload.');
  }
  const data = payload as Payload;
  if (typeof data.vehicleId !== 'string' || !data.vehicleId.trim()) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change requires its remote Vehicle ID.');
  }
  if (operation.operationType === 'delete') return data;
  if (data.userId !== operation.userId) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change payload owner does not match the account.');
  }
  if (!(data.date instanceof Date) || !Number.isFinite(data.date.getTime()) ||
      !(data.createdAt instanceof Date) || !Number.isFinite(data.createdAt.getTime())) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change requires valid date and createdAt values.');
  }
  if (typeof data.odometer !== 'number' || !Number.isSafeInteger(data.odometer) ||
      data.odometer < 0 || data.odometer > 10_000_000) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change odometer is invalid.');
  }
  if (data.notes !== undefined && typeof data.notes !== 'string') {
    throw new OilChangeOutboxOperationError('Legacy Oil Change notes must be a string.');
  }
  const reserved = ['revision', 'isDeleted', 'createOperationId',
    'lastMutationOperationId', 'lastMutationRevision'];
  if (reserved.some((field) => field in data)) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change payload contains reserved sync metadata.');
  }
  return data;
}

async function parentLifecycle(
  transaction: Transaction,
  firestore: Firestore,
  operation: OilChangeOutboxOperation,
  vehicleId: string,
): Promise<'active' | 'deleting'> {
  const snapshot = await transaction.get(doc(firestore, 'vehicles', vehicleId));
  if (!snapshot.exists()) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change parent Vehicle is missing.', 'conflict');
  }
  const parent = snapshot.data();
  if (parent.userId !== operation.userId) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change parent Vehicle belongs to another account.', 'conflict');
  }
  const lifecycle = parent.lifecycle ?? 'active';
  if (lifecycle !== 'active' && lifecycle !== 'deleting') {
    throw new OilChangeOutboxOperationError('Legacy Oil Change parent Vehicle has an invalid lifecycle.', 'conflict');
  }
  return lifecycle;
}

function validateOperation(operation: OilChangeOutboxOperation): Payload {
  if (operation.entityType !== 'oilChange' ||
      !['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change adapter received an unsupported operation.');
  }
  if (typeof operation.operationId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(operation.operationId)) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change operation ID is invalid.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change requires an account ID.');
  }
  if (typeof operation.remoteId !== 'string' || !operation.remoteId.trim() ||
      operation.remoteId.length > 128) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change requires a persisted remote ID.');
  }
  if (!(operation.createdAt instanceof Date) || !Number.isFinite(operation.createdAt.getTime())) {
    throw new OilChangeOutboxOperationError('Legacy Oil Change operation createdAt is invalid.');
  }
  if (operation.operationType !== 'create') baseRevision(operation.baseRevision);
  return validatePayload(operation);
}

/** Revision-checked outbox delivery for the legacy oilChanges collection. */
export async function deliverOilChangeMutation(
  firestore: Firestore,
  operation: OilChangeOutboxOperation,
): Promise<{ revision: number; alreadyApplied: boolean }> {
  const payload = validateOperation(operation);
  const reference = doc(firestore, 'oilChanges', operation.remoteId);

  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (operation.operationType === 'create') {
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId === operation.userId &&
            existing.createOperationId === operation.operationId) {
          return { revision: readRevision(existing.revision), alreadyApplied: true };
        }
        throw new OilChangeOutboxOperationError(
          'Remote legacy Oil Change exists without this create receipt.', 'conflict',
        );
      }
      const lifecycle = await parentLifecycle(
        transaction, firestore, operation, payload.vehicleId as string,
      );
      if (lifecycle !== 'active') {
        throw new OilChangeOutboxOperationError(
          'Cannot create a legacy Oil Change while its Vehicle is deleting.', 'conflict',
        );
      }
      transaction.set(reference, cleanData({
        ...payload,
        revision: 1,
        isDeleted: false,
        createOperationId: operation.operationId,
        lastMutationOperationId: operation.operationId,
        lastMutationRevision: 1,
      }));
      return { revision: 1, alreadyApplied: false };
    }

    const expectedRevision = baseRevision(operation.baseRevision);
    if (!snapshot.exists()) {
      if (operation.operationType === 'delete') {
        const lifecycle = await parentLifecycle(
          transaction, firestore, operation, payload.vehicleId as string,
        );
        if (lifecycle === 'deleting') return { revision: expectedRevision, alreadyApplied: true };
      }
      throw new OilChangeOutboxOperationError(
        'Remote legacy Oil Change is missing; refusing an unproven mutation.', 'conflict',
      );
    }

    const existing = snapshot.data();
    if (existing.userId !== operation.userId || existing.vehicleId !== payload.vehicleId) {
      throw new OilChangeOutboxOperationError(
        'Remote legacy Oil Change owner or Vehicle reference does not match.', 'conflict',
      );
    }
    const currentRevision = readRevision(existing.revision);
    if (existing.lastMutationOperationId === operation.operationId &&
        existing.lastMutationRevision === currentRevision) {
      return { revision: currentRevision, alreadyApplied: true };
    }

    const lifecycle = await parentLifecycle(
      transaction, firestore, operation, payload.vehicleId as string,
    );
    if (operation.operationType === 'delete') {
      if (lifecycle === 'deleting' || existing.isDeleted === true) {
        return { revision: currentRevision, alreadyApplied: true };
      }
      if (currentRevision !== expectedRevision) {
        throw new OilChangeOutboxOperationError(
          `Legacy Oil Change revision conflict: expected ${expectedRevision}, found ${currentRevision}.`,
          'conflict',
        );
      }
      const revision = nextRevision(currentRevision);
      transaction.update(reference, {
        isDeleted: true,
        updatedAt: operation.createdAt,
        revision,
        lastMutationOperationId: operation.operationId,
        lastMutationRevision: revision,
      });
      return { revision, alreadyApplied: false };
    }

    if (existing.isDeleted === true) {
      throw new OilChangeOutboxOperationError('Deleted legacy Oil Changes cannot be updated.', 'conflict');
    }
    if (lifecycle !== 'active') {
      throw new OilChangeOutboxOperationError(
        'Cannot update a legacy Oil Change while its Vehicle is deleting.', 'conflict',
      );
    }
    if (currentRevision !== expectedRevision) {
      throw new OilChangeOutboxOperationError(
        `Legacy Oil Change revision conflict: expected ${expectedRevision}, found ${currentRevision}.`,
        'conflict',
      );
    }
    const revision = nextRevision(currentRevision);
    transaction.update(reference, cleanData({
      date: payload.date,
      odometer: payload.odometer,
      ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
      updatedAt: operation.createdAt,
      revision,
      ...(existing.createOperationId ? { createOperationId: existing.createOperationId } : {}),
      lastMutationOperationId: operation.operationId,
      lastMutationRevision: revision,
    }));
    return { revision, alreadyApplied: false };
  });
}
