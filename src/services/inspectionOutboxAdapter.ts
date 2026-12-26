import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type InspectionOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'entityType' | 'operationType' | 'payload'
> & {
  entityType: 'inspectionChecklistState' | 'inspectionLog';
  operationType: 'create' | 'update' | 'delete';
};

export interface InspectionMutationAcknowledgement {
  status: 'acknowledged';
  alreadyApplied: boolean;
}

export class InspectionOutboxOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InspectionOutboxOperationError';
  }
}

type InspectionPayload = Record<string, unknown>;

function validateOperation(operation: InspectionOutboxOperation): InspectionPayload {
  if (
    operation.entityType !== 'inspectionChecklistState' &&
    operation.entityType !== 'inspectionLog'
  ) {
    throw new InspectionOutboxOperationError('Inspection adapter received an unsupported entity type.');
  }
  if (!['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new InspectionOutboxOperationError('Inspection adapter received an unsupported operation type.');
  }
  if (
    typeof operation.operationId !== 'string' ||
    !operation.operationId.trim() ||
    operation.operationId.length > 128
  ) {
    throw new InspectionOutboxOperationError('Inspection operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new InspectionOutboxOperationError('Inspection operation requires an authenticated account ID.');
  }
  if (typeof operation.remoteId !== 'string' || !operation.remoteId.trim()) {
    throw new InspectionOutboxOperationError('Inspection operation requires its persisted remote ID.');
  }
  if (!operation.payload || typeof operation.payload !== 'object' || Array.isArray(operation.payload)) {
    throw new InspectionOutboxOperationError('Inspection operation requires an object payload.');
  }

  const payload = operation.payload as InspectionPayload;
  if (operation.operationType !== 'delete' && payload.userId !== operation.userId) {
    throw new InspectionOutboxOperationError('Inspection payload owner does not match the outbox account.');
  }
  if (typeof payload.vehicleId !== 'string' || !payload.vehicleId.trim()) {
    throw new InspectionOutboxOperationError('Inspection payload requires its persisted remote Vehicle ID.');
  }

  if (operation.entityType === 'inspectionChecklistState') {
    if (operation.remoteId !== `${operation.userId}_${payload.vehicleId}`) {
      throw new InspectionOutboxOperationError('Checklist remote ID does not match its account and Vehicle.');
    }
    if (operation.operationType !== 'delete') {
      if (!(payload.updatedAt instanceof Date)) {
        throw new InspectionOutboxOperationError('Checklist mutation requires a valid updatedAt date.');
      }
      if (!payload.checkedItems || typeof payload.checkedItems !== 'object' || Array.isArray(payload.checkedItems)) {
        throw new InspectionOutboxOperationError('Checklist mutation requires a checkedItems object.');
      }
      if (Object.values(payload.checkedItems as Record<string, unknown>).some((value) => typeof value !== 'boolean')) {
        throw new InspectionOutboxOperationError('Checklist checkedItems values must be boolean.');
      }
    }
  } else if (operation.entityType === 'inspectionLog') {
    if (operation.remoteId !== operation.remoteId.trim() || operation.remoteId.length > 128) {
      throw new InspectionOutboxOperationError('Inspection log remote ID is invalid.');
    }
    if (operation.operationType === 'update') {
      throw new InspectionOutboxOperationError('Inspection log update operations are unsupported.');
    }
    if (operation.operationType === 'create') {
      if (
        !Number.isSafeInteger(payload.itemCount) ||
        !Number.isSafeInteger(payload.totalItems) ||
        Number(payload.itemCount) < 0 ||
        Number(payload.totalItems) < Number(payload.itemCount) ||
        typeof payload.vehicleName !== 'string' ||
        !(payload.date instanceof Date)
      ) {
        throw new InspectionOutboxOperationError('Inspection log create payload is malformed.');
      }
    }
  }

  return payload;
}

function assertOwnerAndParent(
  data: Record<string, unknown>,
  operation: InspectionOutboxOperation,
  payload: InspectionPayload,
): void {
  if (data.userId !== operation.userId) {
    throw new InspectionOutboxOperationError('Remote Inspection record belongs to another account.');
  }
  if (data.vehicleId !== payload.vehicleId) {
    throw new InspectionOutboxOperationError('Remote Inspection record has a different Vehicle parent.');
  }
}

/**
 * Delivers only persisted Inspection intents. It does not claim outbox rows,
 * retry requests, or start a replay loop; callers must hold a valid lease.
 *
 * Checklist state uses its deterministic account/Vehicle document ID. Logs use
 * their persisted UUID. Create receipts prove an ambiguous create retry, while
 * delete retries are acknowledged only after a read confirms the target absent.
 */
export async function deliverInspectionMutation(
  firestore: Firestore,
  operation: InspectionOutboxOperation,
): Promise<InspectionMutationAcknowledgement> {
  const payload = validateOperation(operation);
  const collectionName = operation.entityType === 'inspectionChecklistState'
    ? 'inspectionChecklistStates'
    : 'inspectionLogs';
  const reference = doc(firestore, collectionName, operation.remoteId);

  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);

    if (operation.operationType === 'delete') {
      if (!snapshot.exists()) {
        return { status: 'acknowledged', alreadyApplied: true };
      }
      const existing = snapshot.data();
      assertOwnerAndParent(existing, operation, payload);
      transaction.delete(reference);
      return { status: 'acknowledged', alreadyApplied: false };
    }

    if (operation.entityType === 'inspectionLog' && operation.operationType !== 'create') {
      throw new InspectionOutboxOperationError('Inspection log supports create and delete only.');
    }

    if (snapshot.exists()) {
      const existing = snapshot.data();
      assertOwnerAndParent(existing, operation, payload);
      if (
        (operation.operationType === 'create' && existing.createOperationId === operation.operationId) ||
        (operation.operationType === 'update' && existing.lastMutationOperationId === operation.operationId)
      ) {
        return { status: 'acknowledged', alreadyApplied: true };
      }
      if (operation.operationType === 'create') {
        throw new InspectionOutboxOperationError(
          'Remote Inspection ID already exists without this operation’s create receipt.',
        );
      }
    } else if (operation.operationType === 'update') {
      throw new InspectionOutboxOperationError(
        'Remote checklist state does not exist; update cannot create it.',
      );
    }

    const write = {
      ...payload,
      lastMutationOperationId: operation.operationId,
      ...(operation.operationType === 'create'
        ? { createOperationId: operation.operationId }
        : {}),
    };
    if (operation.operationType === 'update') {
      transaction.update(reference, cleanData(write));
    } else {
      transaction.set(reference, cleanData(write));
    }
    return { status: 'acknowledged', alreadyApplied: false };
  });
}
