import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import type { Firestore, Timestamp } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type InspectionOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'entityType' | 'operationType' | 'payload' | 'createdAt'
> & {
  entityType: 'inspectionChecklistState' | 'inspectionLog';
  operationType: 'create' | 'update' | 'delete';
};

export interface InspectionMutationAcknowledgement {
  status: 'acknowledged';
  alreadyApplied: boolean;
}

export type InspectionOutboxFailureKind = 'retryable' | 'ambiguous' | 'permanent' | 'conflict';

export class InspectionOutboxOperationError extends Error {
  constructor(
    message: string,
    public readonly kind: InspectionOutboxFailureKind = 'permanent',
  ) {
    super(message);
    this.name = 'InspectionOutboxOperationError';
  }
}

type InspectionPayload = Record<string, unknown>;

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function remoteMillis(value: unknown): number | null {
  if (value instanceof Date) return validDate(value) ? value.getTime() : null;
  if (value && typeof value === 'object' && 'toMillis' in value &&
      typeof (value as Timestamp).toMillis === 'function') {
    return (value as Timestamp).toMillis();
  }
  return null;
}

function validateOperation(operation: InspectionOutboxOperation): InspectionPayload {
  if (operation.entityType !== 'inspectionChecklistState' && operation.entityType !== 'inspectionLog') {
    throw new InspectionOutboxOperationError('Inspection adapter received an unsupported entity type.');
  }
  if (!['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new InspectionOutboxOperationError('Inspection adapter received an unsupported operation type.');
  }
  if (typeof operation.operationId !== 'string' || !operation.operationId.trim() || operation.operationId.length > 128) {
    throw new InspectionOutboxOperationError('Inspection operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new InspectionOutboxOperationError('Inspection operation requires an authenticated account ID.');
  }
  if (typeof operation.remoteId !== 'string' || !operation.remoteId.trim()) {
    throw new InspectionOutboxOperationError('Inspection operation requires its persisted remote ID.');
  }
  if (!validDate(operation.createdAt)) {
    throw new InspectionOutboxOperationError('Inspection operation requires a valid createdAt date.');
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
      if (!validDate(payload.updatedAt)) {
        throw new InspectionOutboxOperationError('Checklist mutation requires a valid updatedAt date.');
      }
      if (!payload.checkedItems || typeof payload.checkedItems !== 'object' || Array.isArray(payload.checkedItems)) {
        throw new InspectionOutboxOperationError('Checklist mutation requires a checkedItems object.');
      }
      if (Object.values(payload.checkedItems as Record<string, unknown>).some((value) => typeof value !== 'boolean')) {
        throw new InspectionOutboxOperationError('Checklist checkedItems values must be boolean.');
      }
    }
  } else {
    if (operation.remoteId !== operation.remoteId.trim() || operation.remoteId.length > 128) {
      throw new InspectionOutboxOperationError('Inspection log remote ID is invalid.');
    }
    if (operation.operationType === 'update') {
      throw new InspectionOutboxOperationError('Inspection log update operations are unsupported.');
    }
    if (operation.operationType === 'create' && (
      !Number.isSafeInteger(payload.itemCount) ||
      !Number.isSafeInteger(payload.totalItems) ||
      Number(payload.itemCount) < 0 ||
      Number(payload.totalItems) < Number(payload.itemCount) ||
      typeof payload.vehicleName !== 'string' ||
      !validDate(payload.date)
    )) {
      throw new InspectionOutboxOperationError('Inspection log create payload is malformed.');
    }
  }
  return payload;
}

function assertOwnerAndParent(data: Record<string, unknown>, operation: InspectionOutboxOperation, payload: InspectionPayload): void {
  if (data.userId !== operation.userId) {
    throw new InspectionOutboxOperationError('Remote Inspection record belongs to another account.', 'conflict');
  }
  if (data.vehicleId !== payload.vehicleId) {
    throw new InspectionOutboxOperationError('Remote Inspection record has a different Vehicle parent.', 'conflict');
  }
}

function isSuperseded(data: Record<string, unknown>, operation: InspectionOutboxOperation, payload: InspectionPayload): boolean {
  const current = remoteMillis(data.updatedAt);
  const incoming = operation.operationType === 'delete'
    ? operation.createdAt.getTime()
    : remoteMillis(payload.updatedAt);
  return current !== null && incoming !== null && current >= incoming;
}

/**
 * Checklist writes are timestamp-ordered upserts. An older retry is acknowledged
 * as superseded and cannot overwrite a newer cloud state. Delete intents use their
 * durable outbox creation time as a tombstone ordering value.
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

  return runTransaction<InspectionMutationAcknowledgement>(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (operation.operationType === 'delete') {
      if (operation.entityType === 'inspectionChecklistState') {
        const assertVehicleStillActive = async (): Promise<boolean> => {
          const vehicleSnapshot = await transaction.get(doc(firestore, 'vehicles', payload.vehicleId as string));
          if (!vehicleSnapshot.exists()) {
            throw new InspectionOutboxOperationError(
              'Checklist delete cannot verify its remote Vehicle parent.',
              'conflict',
            );
          }
          const vehicle = vehicleSnapshot.data();
          if (vehicle.userId !== operation.userId) {
            throw new InspectionOutboxOperationError(
              'Checklist delete Vehicle belongs to another account.',
              'conflict',
            );
          }
          const lifecycle = vehicle.lifecycle ?? 'active';
          if (lifecycle === 'deleting') return false;
          if (lifecycle !== 'active') {
            throw new InspectionOutboxOperationError(
              `Checklist delete Vehicle has unsupported lifecycle state: ${String(lifecycle)}.`,
              'conflict',
            );
          }
          return true;
        };
        if (snapshot.exists()) {
          const existing = snapshot.data();
          assertOwnerAndParent(existing, operation, payload);
          if (existing.isDeleted === true && existing.lastMutationOperationId === operation.operationId) {
            return { status: 'acknowledged', alreadyApplied: true };
          }
          if (isSuperseded(existing, operation, payload)) {
            return { status: 'acknowledged', alreadyApplied: true };
          }
          // A Vehicle deletion reservation owns cleanup of all child records.
          // Do not attempt a checklist update/create against a non-active parent.
          if (!(await assertVehicleStillActive())) {
            return { status: 'acknowledged', alreadyApplied: true };
          }
          transaction.set(reference, cleanData({
            userId: operation.userId,
            vehicleId: payload.vehicleId,
            checkedItems: {},
            isDeleted: true,
            updatedAt: operation.createdAt,
            lastMutationOperationId: operation.operationId,
          }), { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt', 'lastMutationOperationId'] });
          return { status: 'acknowledged', alreadyApplied: false };
        }
        // If another device already reserved Vehicle deletion, its child-drain
        // phase is responsible for this missing checklist; creating a tombstone
        // would fail the active-parent create rule and block the outbox.
        if (!(await assertVehicleStillActive())) {
          return { status: 'acknowledged', alreadyApplied: true };
        }
        // Retain a tombstone so a delayed create retry cannot resurrect this state.
        transaction.set(reference, cleanData({
          userId: operation.userId,
          vehicleId: payload.vehicleId,
          checkedItems: {},
          isDeleted: true,
          updatedAt: operation.createdAt,
          createOperationId: operation.operationId,
          lastMutationOperationId: operation.operationId,
        }));
        return { status: 'acknowledged', alreadyApplied: false };
      }
      if (snapshot.exists()) {
        const existing = snapshot.data();
        assertOwnerAndParent(existing, operation, payload);
        if (existing.isDeleted === true) {
          return { status: 'acknowledged', alreadyApplied: true };
        }
        transaction.set(reference, cleanData({
          isDeleted: true,
          updatedAt: serverTimestamp(),
          lastMutationOperationId: operation.operationId,
        }), {
          mergeFields: ['isDeleted', 'updatedAt', 'lastMutationOperationId'],
        });
        return { status: 'acknowledged', alreadyApplied: false };
      }

      // If the parent is already gone or deleting, its cascade owns child cleanup.
      // Otherwise retain a versioned tombstone so a delayed create retry cannot
      // recreate a log that was deleted before its first remote materialization.
      const vehicleSnapshot = await transaction.get(doc(firestore, 'vehicles', payload.vehicleId as string));
      if (!vehicleSnapshot.exists()) return { status: 'acknowledged', alreadyApplied: true };
      const vehicle = vehicleSnapshot.data();
      if (vehicle.userId !== operation.userId) {
        throw new InspectionOutboxOperationError('Inspection log Vehicle belongs to another account.', 'conflict');
      }
      const lifecycle = vehicle.lifecycle ?? 'active';
      if (lifecycle === 'deleting') return { status: 'acknowledged', alreadyApplied: true };
      if (lifecycle !== 'active') {
        throw new InspectionOutboxOperationError(
          `Inspection log Vehicle has unsupported lifecycle state: ${String(lifecycle)}.`,
          'conflict',
        );
      }
      transaction.set(reference, cleanData({
        userId: operation.userId,
        vehicleId: payload.vehicleId,
        isDeleted: true,
        updatedAt: serverTimestamp(),
        lastMutationOperationId: operation.operationId,
      }));
      return { status: 'acknowledged', alreadyApplied: false };
    }

    if (snapshot.exists()) {
      const existing = snapshot.data();
      assertOwnerAndParent(existing, operation, payload);
      if (
        (operation.operationType === 'create' && (existing.createOperationId === operation.operationId || existing.lastMutationOperationId === operation.operationId)) ||
        (operation.operationType === 'update' && existing.lastMutationOperationId === operation.operationId)
      ) {
        return { status: 'acknowledged', alreadyApplied: true };
      }
      if (operation.entityType === 'inspectionLog') {
        throw new InspectionOutboxOperationError(
          'Remote Inspection log ID already exists without this operation’s create receipt.',
          'conflict',
        );
      }
      if (isSuperseded(existing, operation, payload)) {
        return { status: 'acknowledged', alreadyApplied: true };
      }
      // Upsert checklist state without changing its immutable original create receipt.
      const preserveCreateReceipt = Object.prototype.hasOwnProperty.call(existing, 'createOperationId');
      transaction.set(reference, cleanData({
        ...payload,
        ...(preserveCreateReceipt ? { createOperationId: existing.createOperationId } : {}),
        isDeleted: false,
        lastMutationOperationId: operation.operationId,
      }), {
        mergeFields: [
          'userId', 'vehicleId', 'checkedItems', 'updatedAt', 'isDeleted', 'lastMutationOperationId',
          ...(preserveCreateReceipt ? ['createOperationId'] : []),
        ],
      });
      return { status: 'acknowledged', alreadyApplied: false };
    }

    // An update may recreate a checklist after an online delete; checklist is
    // explicitly upsert-like. Its deterministic ID and timestamp order fence stale retries.
    transaction.set(reference, cleanData({
      ...payload,
      createOperationId: operation.operationId,
      isDeleted: false,
      updatedAt: serverTimestamp(),
      lastMutationOperationId: operation.operationId,
    }));
    return { status: 'acknowledged', alreadyApplied: false };
  }).catch((error: unknown) => {
    if (error instanceof InspectionOutboxOperationError) throw error;
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
    const retryable = code.endsWith('aborted');
    const ambiguous = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal'].some(
      (candidate) => code.endsWith(candidate),
    );
    throw new InspectionOutboxOperationError(
      error instanceof Error ? error.message : 'Inspection remote mutation failed.',
      retryable ? 'retryable' : ambiguous ? 'ambiguous' : 'permanent',
    );
  });
}
