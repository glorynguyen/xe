import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { DEFAULT_REMINDER_TYPES } from './defaults';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type MaintenanceRecordOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'createdAt' | 'baseRevision'
> & {
  entityType: 'maintenanceRecord';
  operationType: 'create' | 'update' | 'delete';
};

export interface MaintenanceRecordMutationAcknowledgement {
  status: 'acknowledged';
  revision: number;
  alreadyApplied: boolean;
}

export type MaintenanceRecordOutboxFailureKind = 'retryable' | 'permanent' | 'conflict';

export class MaintenanceRecordOutboxOperationError extends Error {
  constructor(
    message: string,
    public readonly kind: MaintenanceRecordOutboxFailureKind = 'permanent',
  ) {
    super(message);
    this.name = 'MaintenanceRecordOutboxOperationError';
  }
}

export class MaintenanceRecordRevisionConflictError extends MaintenanceRecordOutboxOperationError {
  constructor(
    public readonly expectedRevision: number,
    public readonly actualRevision: number,
  ) {
    super(
      `Maintenance Record revision conflict: expected ${expectedRevision}, found ${actualRevision}.`,
      'conflict',
    );
    this.name = 'MaintenanceRecordRevisionConflictError';
  }
}

type Payload = Record<string, unknown>;

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new MaintenanceRecordOutboxOperationError(
      'Remote Maintenance Record revision must be a non-negative safe integer.',
    );
  }
  return value;
}

function nextRevision(revision: number): number {
  if (revision === Number.MAX_SAFE_INTEGER) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record revision cannot be incremented safely.',
    );
  }
  return revision + 1;
}

function validateBaseRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record update/delete requires a valid persisted base revision.',
    );
  }
  return value;
}

function validateOperation(operation: MaintenanceRecordOutboxOperation): Payload {
  if (operation.entityType !== 'maintenanceRecord') {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record adapter received an unsupported entity type.',
    );
  }
  if (!['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record adapter received an unsupported operation type.',
    );
  }
  if (
    typeof operation.operationId !== 'string' ||
    !operation.operationId.trim() ||
    operation.operationId.length > 128
  ) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record operation ID must contain 1–128 characters.',
    );
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record operation requires an authenticated account ID.',
    );
  }
  if (
    typeof operation.remoteId !== 'string' ||
    !operation.remoteId.trim() ||
    operation.remoteId.length > 128
  ) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record operation requires a valid persisted remote ID.',
    );
  }
  if (!isValidDate(operation.createdAt)) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record operation requires a valid createdAt date.',
    );
  }

  if (operation.operationType === 'delete') {
    if (
      !operation.payload ||
      typeof operation.payload !== 'object' ||
      Array.isArray(operation.payload) ||
      typeof (operation.payload as Payload).vehicleId !== 'string' ||
      !(operation.payload as Payload).vehicleId
    ) {
      throw new MaintenanceRecordOutboxOperationError(
        'Maintenance Record delete requires its persisted remote Vehicle ID.',
      );
    }
    validateBaseRevision(operation.baseRevision);
    return operation.payload as Payload;
  }

  if (
    !operation.payload ||
    typeof operation.payload !== 'object' ||
    Array.isArray(operation.payload)
  ) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record create/update requires an object payload.',
    );
  }

  const payload = operation.payload as Payload;
  if (payload.userId !== operation.userId) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record payload owner does not match the outbox account.',
    );
  }
  if (typeof payload.vehicleId !== 'string' || !payload.vehicleId.trim()) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record payload requires its persisted remote Vehicle ID.',
    );
  }
  if (typeof payload.reminderTypeId !== 'string' || !payload.reminderTypeId.trim()) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record payload requires its persisted remote reminder type ID.',
    );
  }
  if (!isValidDate(payload.date) || !isValidDate(payload.createdAt)) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record payload requires valid date and createdAt values.',
    );
  }
  if (
    typeof payload.odometer !== 'number' ||
    !Number.isFinite(payload.odometer) ||
    payload.odometer < 0
  ) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record payload requires a non-negative finite odometer value.',
    );
  }

  const reservedFields = [
    'revision',
    'isDeleted',
    'createOperationId',
    'lastMutationOperationId',
    'lastMutationRevision',
  ];
  if (reservedFields.some((field) => field in payload)) {
    throw new MaintenanceRecordOutboxOperationError(
      'Maintenance Record payload contains reserved server-managed sync metadata.',
    );
  }

  if (operation.operationType === 'update') validateBaseRevision(operation.baseRevision);
  return payload;
}

function assertOwnerAndParent(
  data: Payload,
  operation: MaintenanceRecordOutboxOperation,
  payload: Payload,
): void {
  if (data.userId !== operation.userId) {
    throw new MaintenanceRecordOutboxOperationError(
      'Remote Maintenance Record belongs to another account.',
      'conflict',
    );
  }
  if (data.vehicleId !== payload.vehicleId) {
    throw new MaintenanceRecordOutboxOperationError(
      'Remote Maintenance Record has a different immutable Vehicle parent.',
      'conflict',
    );
  }
}

async function assertActiveParents(
  transaction: Parameters<Parameters<typeof runTransaction>[1]>[0],
  firestore: Firestore,
  operation: MaintenanceRecordOutboxOperation,
  payload: Payload,
): Promise<void> {
  const vehicleSnapshot = await transaction.get(
    doc(firestore, 'vehicles', payload.vehicleId as string),
  );
  if (!vehicleSnapshot.exists()) {
    throw new MaintenanceRecordOutboxOperationError(
      'Remote Vehicle parent does not exist.',
      'conflict',
    );
  }
  const vehicle = vehicleSnapshot.data();
  if (vehicle.userId !== operation.userId) {
    throw new MaintenanceRecordOutboxOperationError(
      'Remote Vehicle parent belongs to another account.',
      'conflict',
    );
  }
  if ((vehicle.lifecycle ?? 'active') !== 'active') {
    throw new MaintenanceRecordOutboxOperationError(
      'Remote Vehicle parent is not active.',
      'conflict',
    );
  }

  const reminderTypeId = payload.reminderTypeId;
  if (
    typeof reminderTypeId === 'string' &&
    !DEFAULT_REMINDER_TYPES.some((type) => type.id === reminderTypeId)
  ) {
    const reminderSnapshot = await transaction.get(
      doc(firestore, 'reminderTypes', reminderTypeId),
    );
    if (!reminderSnapshot.exists()) {
      throw new MaintenanceRecordOutboxOperationError(
        'Remote custom reminder type does not exist.',
        'conflict',
      );
    }
    const reminderType = reminderSnapshot.data();
    if (
      reminderType.userId !== operation.userId ||
      reminderType.isCustom !== true ||
      (reminderType.vehicleId !== undefined &&
        String(reminderType.vehicleId) !== String(payload.vehicleId))
    ) {
      throw new MaintenanceRecordOutboxOperationError(
        'Remote custom reminder type has a different owner or Vehicle parent.',
        'conflict',
      );
    }
  }
}

function classifyFirestoreError(error: unknown): MaintenanceRecordOutboxOperationError {
  if (error instanceof MaintenanceRecordOutboxOperationError) return error;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const retryable = [
    'unavailable',
    'deadline-exceeded',
    'aborted',
    'resource-exhausted',
    'internal',
  ].some((candidate) => code.endsWith(candidate));
  return new MaintenanceRecordOutboxOperationError(
    error instanceof Error ? error.message : 'Maintenance Record remote mutation failed.',
    retryable ? 'retryable' : 'permanent',
  );
}

/**
 * Delivers a persisted Maintenance Record intent. The caller must already own
 * the outbox lease and satisfy account/dependency eligibility; this adapter
 * never claims rows or starts a replay loop.
 */
export async function deliverMaintenanceRecordMutation(
  firestore: Firestore,
  operation: MaintenanceRecordOutboxOperation,
): Promise<MaintenanceRecordMutationAcknowledgement> {
  const payload = validateOperation(operation);
  const recordRef = doc(firestore, 'maintenanceRecords', operation.remoteId);
  const baseRevision =
    operation.operationType === 'create' ? undefined : validateBaseRevision(operation.baseRevision);

  try {
    return await runTransaction(firestore, async (transaction) => {
      const snapshot = await transaction.get(recordRef);

      if (operation.operationType === 'create') {
        if (snapshot.exists()) {
          const existing = snapshot.data();
          if (
            existing.userId === operation.userId &&
            existing.createOperationId === operation.operationId &&
            readRevision(existing.revision) >= 1
          ) {
            return { status: 'acknowledged', revision: 1, alreadyApplied: true };
          }
          throw new MaintenanceRecordOutboxOperationError(
            'Remote Maintenance Record ID already exists without this operation’s create receipt.',
            'conflict',
          );
        }

        await assertActiveParents(transaction, firestore, operation, payload);
        transaction.set(
          recordRef,
          cleanData({
            ...payload,
            revision: 1,
            isDeleted: false,
            createOperationId: operation.operationId,
            lastMutationOperationId: operation.operationId,
            lastMutationRevision: 1,
          }),
        );
        return { status: 'acknowledged', revision: 1, alreadyApplied: false };
      }

      if (!snapshot.exists()) {
        if (operation.operationType === 'delete') {
          const vehicleSnapshot = await transaction.get(
            doc(firestore, 'vehicles', payload.vehicleId as string),
          );
          if (
            vehicleSnapshot.exists() &&
            vehicleSnapshot.data().userId === operation.userId &&
            vehicleSnapshot.data().lifecycle === 'deleting'
          ) {
            // The parent Vehicle delete reservation owns the child collection drain.
            return {
              status: 'acknowledged',
              revision: baseRevision as number,
              alreadyApplied: true,
            };
          }
        }
        throw new MaintenanceRecordOutboxOperationError(
          'Remote Maintenance Record is missing; refusing to acknowledge an unproven mutation.',
          'conflict',
        );
      }

      const existing = snapshot.data();
      if (existing.userId !== operation.userId) {
        throw new MaintenanceRecordOutboxOperationError(
          'Remote Maintenance Record belongs to another account.',
          'conflict',
        );
      }

      const currentRevision = readRevision(existing.revision);
      if (operation.operationType === 'update') {
        if (
          existing.lastMutationOperationId === operation.operationId &&
          existing.lastMutationRevision === (baseRevision as number) + 1 &&
          currentRevision >= (baseRevision as number) + 1
        ) {
          return {
            status: 'acknowledged',
            revision: (baseRevision as number) + 1,
            alreadyApplied: true,
          };
        }
        if (existing.isDeleted === true) {
          throw new MaintenanceRecordOutboxOperationError(
            'Deleted Maintenance Records cannot be updated.',
            'conflict',
          );
        }
        assertOwnerAndParent(existing, operation, payload);
        await assertActiveParents(transaction, firestore, operation, payload);
        if (currentRevision !== baseRevision) {
          throw new MaintenanceRecordRevisionConflictError(baseRevision as number, currentRevision);
        }
        const revision = nextRevision(currentRevision);
        const updates: Payload = { ...payload };
        delete updates.userId;
        delete updates.vehicleId;
        delete updates.createdAt;
        transaction.update(
          recordRef,
          cleanData({
            ...updates,
            updatedAt: operation.createdAt,
            revision,
            lastMutationOperationId: operation.operationId,
            lastMutationRevision: revision,
          }),
        );
        return { status: 'acknowledged', revision, alreadyApplied: false };
      }

      if (existing.isDeleted === true) {
        return {
          status: 'acknowledged',
          revision: currentRevision,
          alreadyApplied: true,
        };
      }
      if (existing.vehicleId !== payload.vehicleId) {
        throw new MaintenanceRecordOutboxOperationError(
          'Remote Maintenance Record has a different immutable Vehicle parent.',
          'conflict',
        );
      }
      const vehicleSnapshot = await transaction.get(
        doc(firestore, 'vehicles', payload.vehicleId as string),
      );
      if (!vehicleSnapshot.exists() || vehicleSnapshot.data().userId !== operation.userId) {
        throw new MaintenanceRecordOutboxOperationError(
          'Remote Vehicle parent is missing or belongs to another account.',
          'conflict',
        );
      }
      if ((vehicleSnapshot.data().lifecycle ?? 'active') === 'deleting') {
        return {
          status: 'acknowledged',
          revision: currentRevision,
          alreadyApplied: true,
        };
      }
      if ((vehicleSnapshot.data().lifecycle ?? 'active') !== 'active') {
        throw new MaintenanceRecordOutboxOperationError(
          'Remote Vehicle parent has an unsupported lifecycle state.',
          'conflict',
        );
      }
      if (currentRevision !== baseRevision) {
        throw new MaintenanceRecordRevisionConflictError(baseRevision as number, currentRevision);
      }
      const revision = nextRevision(currentRevision);
      transaction.update(recordRef, {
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
