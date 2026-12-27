import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore, Transaction } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { cleanData } from '../utils/cleanData';

export type ReminderTypeOutboxOperation = Pick<
  SyncOutboxEntry,
  'operationId' | 'userId' | 'remoteId' | 'entityType' | 'operationType' | 'payload' | 'createdAt' | 'dependsOnOperationIds'
> & {
  entityType: 'reminderType';
  operationType: 'create' | 'update' | 'delete';
};

export interface ReminderTypeMutationAcknowledgement {
  status: 'acknowledged';
  alreadyApplied: boolean;
}

export type ReminderTypeOutboxFailureKind = 'retryable' | 'ambiguous' | 'permanent' | 'conflict';

export class ReminderTypeOutboxOperationError extends Error {
  constructor(
    message: string,
    public readonly kind: ReminderTypeOutboxFailureKind = 'permanent',
  ) {
    super(message);
    this.name = 'ReminderTypeOutboxOperationError';
  }
}

type Payload = Record<string, unknown>;

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function validateOperation(operation: ReminderTypeOutboxOperation): Payload | null {
  if (operation.entityType !== 'reminderType') {
    throw new ReminderTypeOutboxOperationError('Reminder Type adapter received an unsupported entity type.');
  }
  if (!['create', 'update', 'delete'].includes(operation.operationType)) {
    throw new ReminderTypeOutboxOperationError('Reminder Type adapter received an unsupported operation type.');
  }
  if (
    typeof operation.operationId !== 'string' ||
    !operation.operationId.trim() ||
    operation.operationId.length > 128
  ) {
    throw new ReminderTypeOutboxOperationError('Reminder Type operation ID must contain 1–128 characters.');
  }
  if (typeof operation.userId !== 'string' || !operation.userId.trim()) {
    throw new ReminderTypeOutboxOperationError('Reminder Type operation requires an authenticated account ID.');
  }
  if (typeof operation.remoteId !== 'string' || !operation.remoteId.trim() || operation.remoteId.length > 128) {
    throw new ReminderTypeOutboxOperationError('Reminder Type operation requires a valid persisted remote ID.');
  }
  if (!validDate(operation.createdAt)) {
    throw new ReminderTypeOutboxOperationError('Reminder Type operation requires a valid createdAt date.');
  }

  if (operation.operationType === 'delete') {
    if (operation.payload !== null && (
      !operation.payload ||
      typeof operation.payload !== 'object' ||
      Array.isArray(operation.payload)
    )) {
      throw new ReminderTypeOutboxOperationError('Reminder Type delete payload must be null or an object.');
    }
    const payload = operation.payload as Payload | null;
    if (payload?.vehicleId !== undefined &&
      (typeof payload.vehicleId !== 'string' || !payload.vehicleId.trim())) {
      throw new ReminderTypeOutboxOperationError('Reminder Type delete Vehicle ID is invalid.');
    }
    return payload;
  }

  if (!operation.payload || typeof operation.payload !== 'object' || Array.isArray(operation.payload)) {
    throw new ReminderTypeOutboxOperationError('Reminder Type create/update requires an object payload.');
  }
  const payload = operation.payload as Payload;
  if (payload.userId !== operation.userId || payload.isCustom !== true) {
    throw new ReminderTypeOutboxOperationError('Reminder Type payload must be custom and owned by the outbox account.');
  }
  if (typeof payload.name !== 'string' || !payload.name.trim()) {
    throw new ReminderTypeOutboxOperationError('Reminder Type payload requires a non-empty name.');
  }
  if (payload.vehicleId !== undefined &&
    (typeof payload.vehicleId !== 'string' || !payload.vehicleId.trim())) {
    throw new ReminderTypeOutboxOperationError('Reminder Type Vehicle ID must be a persisted remote ID string.');
  }
  for (const key of ['defaultIntervalKm', 'defaultIntervalDays']) {
    if (payload[key] !== undefined &&
      (typeof payload[key] !== 'number' || !Number.isFinite(payload[key]) || payload[key] <= 0)) {
      throw new ReminderTypeOutboxOperationError(`Reminder Type ${key} must be a positive finite number.`);
    }
  }
  if ('createOperationId' in payload || 'lastMutationOperationId' in payload) {
    throw new ReminderTypeOutboxOperationError('Reminder Type payload contains reserved sync metadata.');
  }
  return payload;
}

async function assertVehicleParent(
  transaction: Transaction,
  firestore: Firestore,
  operation: ReminderTypeOutboxOperation,
  vehicleId: string,
  allowDeleting = false,
): Promise<'active' | 'deleting'> {
  const snapshot = await transaction.get(doc(firestore, 'vehicles', vehicleId));
  if (!snapshot.exists()) {
    throw new ReminderTypeOutboxOperationError(
      'Reminder Type Vehicle parent is missing; refusing to deliver an orphan.',
      'conflict',
    );
  }
  const vehicle = snapshot.data();
  if (vehicle.userId !== operation.userId) {
    throw new ReminderTypeOutboxOperationError('Reminder Type Vehicle parent belongs to another account.', 'conflict');
  }
  const lifecycle = vehicle.lifecycle ?? 'active';
  if (lifecycle === 'deleting' && allowDeleting) return 'deleting';
  if (lifecycle !== 'active') {
    throw new ReminderTypeOutboxOperationError(
      `Reminder Type Vehicle parent is not active (lifecycle: ${String(lifecycle)}).`,
      'conflict',
    );
  }
  return 'active';
}

function classifyRemoteError(error: unknown): ReminderTypeOutboxOperationError {
  if (error instanceof ReminderTypeOutboxOperationError) return error;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const retryable = code.endsWith('aborted');
  const ambiguous = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal']
    .some((candidate) => code.endsWith(candidate));
  return new ReminderTypeOutboxOperationError(
    error instanceof Error ? error.message : 'Reminder Type remote mutation failed.',
    retryable ? 'retryable' : ambiguous ? 'ambiguous' : 'permanent',
  );
}

/**
 * Delivers a persisted custom Reminder Type intent. The caller must already
 * own the outbox lease and satisfy account/dependency eligibility. This adapter
 * does not claim rows, retry requests, or start a replay loop.
 *
 * User-wide custom types omit vehicleId; Vehicle-scoped types must reference an
 * active Vehicle. A Vehicle deletion reservation owns cleanup of its children.
 */
export async function deliverReminderTypeMutation(
  firestore: Firestore,
  operation: ReminderTypeOutboxOperation,
): Promise<ReminderTypeMutationAcknowledgement> {
  const payload = validateOperation(operation);
  const reference = doc(firestore, 'reminderTypes', operation.remoteId);

  try {
    return await runTransaction(firestore, async (transaction) => {
      const snapshot = await transaction.get(reference);

      if (operation.operationType === 'create') {
        if (snapshot.exists()) {
          const existing = snapshot.data();
          if (
            existing.userId === operation.userId &&
            existing.createOperationId === operation.operationId
          ) {
            return { status: 'acknowledged', alreadyApplied: true };
          }
          throw new ReminderTypeOutboxOperationError(
            'Remote Reminder Type ID already exists without this operation’s create receipt.',
            'conflict',
          );
        }

        if (payload?.vehicleId) {
          await assertVehicleParent(transaction, firestore, operation, payload.vehicleId as string);
        }
        transaction.set(reference, cleanData({
          ...payload,
          createOperationId: operation.operationId,
          lastMutationOperationId: operation.operationId,
        }));
        return { status: 'acknowledged', alreadyApplied: false };
      }

      if (operation.operationType === 'update') {
        if (!snapshot.exists()) {
          throw new ReminderTypeOutboxOperationError(
            'Remote Reminder Type is missing; update cannot create it.',
            'conflict',
          );
        }
        const existing = snapshot.data();
        if (existing.userId !== operation.userId) {
          throw new ReminderTypeOutboxOperationError('Remote Reminder Type belongs to another account.', 'conflict');
        }
        if ((existing.vehicleId ?? null) !== (payload?.vehicleId ?? null)) {
          throw new ReminderTypeOutboxOperationError(
            'Remote Reminder Type Vehicle parent is immutable.',
            'conflict',
          );
        }
        if (existing.lastMutationOperationId === operation.operationId) {
          return { status: 'acknowledged', alreadyApplied: true };
        }
        // A create receipt is the expected baseline for the first update. Any
        // different later mutation receipt means this operation is stale; do
        // not replay its older snapshot over a newer remote mutation.
        if (
          existing.lastMutationOperationId !== undefined &&
          existing.lastMutationOperationId !== existing.createOperationId &&
          !operation.dependsOnOperationIds?.includes(existing.lastMutationOperationId)
        ) {
          throw new ReminderTypeOutboxOperationError(
            'Remote Reminder Type has a newer mutation receipt; refusing to apply a stale update.',
            'conflict',
          );
        }
        if (payload?.vehicleId) {
          await assertVehicleParent(transaction, firestore, operation, payload.vehicleId as string);
        }
        transaction.update(reference, cleanData({
          name: payload?.name,
          ...(payload?.icon !== undefined ? { icon: payload.icon } : {}),
          isCustom: true,
          ...(payload?.defaultIntervalKm !== undefined
            ? { defaultIntervalKm: payload.defaultIntervalKm }
            : {}),
          ...(payload?.defaultIntervalDays !== undefined
            ? { defaultIntervalDays: payload.defaultIntervalDays }
            : {}),
          lastMutationOperationId: operation.operationId,
        }));
        return { status: 'acknowledged', alreadyApplied: false };
      }

      if (!snapshot.exists()) {
        return { status: 'acknowledged', alreadyApplied: true };
      }
      const existing = snapshot.data();
      if (existing.userId !== operation.userId) {
        throw new ReminderTypeOutboxOperationError('Remote Reminder Type belongs to another account.', 'conflict');
      }
      const vehicleId = (payload?.vehicleId ?? existing.vehicleId) as string | undefined;
      if ((existing.vehicleId ?? null) !== (vehicleId ?? null)) {
        throw new ReminderTypeOutboxOperationError(
          'Reminder Type delete Vehicle parent does not match the remote record.',
          'conflict',
        );
      }
      if (vehicleId) {
        const lifecycle = await assertVehicleParent(
          transaction,
          firestore,
          operation,
          vehicleId,
          true,
        );
        if (lifecycle === 'deleting') {
          // The parent Vehicle's child-drain phase owns cleanup.
          return { status: 'acknowledged', alreadyApplied: true };
        }
      }
      transaction.delete(reference);
      return { status: 'acknowledged', alreadyApplied: false };
    });
  } catch (error) {
    throw classifyRemoteError(error);
  }
}
