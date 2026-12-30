import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { SyncOutboxEntry } from './localDb';
import { assertVehicleBaseRevision, nextVehicleRevision, readVehicleRevision, VehicleRevisionConflictError } from './vehicleRevision';
import { cleanData } from '../utils/cleanData';

export type VehicleOutboxOperation = Pick<SyncOutboxEntry, 'operationId' | 'userId' | 'remoteId' | 'operationType' | 'payload' | 'baseRevision'> & { entityType: 'vehicle'; operationType: 'create' | 'update' };
export interface VehicleMutationAcknowledgement { status: 'acknowledged'; revision: number; alreadyApplied: boolean; }
export class VehicleOutboxOperationError extends Error { constructor(message: string) { super(message); this.name = 'VehicleOutboxOperationError'; } }

function validateOperation(operation: VehicleOutboxOperation): Record<string, unknown> {
  if (!operation.operationId.trim() || operation.operationId.length > 128 || operation.operationId.includes('/')) throw new VehicleOutboxOperationError('Vehicle operation ID must contain 1–128 characters and cannot contain "/".');
  if (!operation.userId.trim()) throw new VehicleOutboxOperationError('Vehicle operation requires an authenticated user ID.');
  if (!operation.remoteId.trim()) throw new VehicleOutboxOperationError('Vehicle operation requires its persisted remote ID.');
  if (!operation.payload || typeof operation.payload !== 'object' || Array.isArray(operation.payload)) throw new VehicleOutboxOperationError('Vehicle create/update requires an object payload.');
  if (operation.payload.userId !== operation.userId) throw new VehicleOutboxOperationError('Vehicle payload owner does not match the outbox account.');
  return operation.payload;
}
function assertCreatePayload(payload: Record<string, unknown>): void {
  if (payload.revision !== 1 || payload.lifecycle !== 'active') throw new VehicleOutboxOperationError('Vehicle create payload must start at revision 1 with active lifecycle.');
  if (['deleteOperationId', 'deleteRequestedAt', 'createOperationId', 'lastMutationOperationId', 'lastMutationRevision'].some((key) => key in payload)) throw new VehicleOutboxOperationError('Vehicle create payload contains reserved sync metadata.');
}
function assertUpdatePayload(payload: Record<string, unknown>): void {
  const reserved = ['revision', 'lifecycle', 'deleteOperationId', 'deleteRequestedAt', 'createOperationId', 'lastMutationOperationId', 'lastMutationRevision'];
  if (reserved.some((key) => key in payload)) throw new VehicleOutboxOperationError('Vehicle update payload contains reserved sync metadata.');
}
type CanonicalValue = null | boolean | number | string | CanonicalValue[] | { [key: string]: CanonicalValue };
function canonicalize(value: unknown): CanonicalValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new VehicleOutboxOperationError('Vehicle payload contains a non-finite number.'); return value; }
  if (value instanceof Date) { if (!Number.isFinite(value.getTime())) throw new VehicleOutboxOperationError('Vehicle payload contains an invalid Date.'); return { $date: value.toISOString() }; }
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  if (typeof value === 'object') {
    const timestamp = value as { toDate?: () => Date };
    if (typeof timestamp.toDate === 'function') { const date = timestamp.toDate(); if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new VehicleOutboxOperationError('Vehicle payload contains an invalid timestamp.'); return { $date: date.toISOString() }; }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new VehicleOutboxOperationError('Vehicle payload contains an unsupported object type.');
    const record = value as Record<string, unknown>, canonical: Record<string, CanonicalValue> = {};
    for (const key of Object.keys(record).sort()) { if (record[key] === undefined) throw new VehicleOutboxOperationError('Vehicle payload contains an undefined nested value.'); canonical[key] = canonicalize(record[key]); }
    return canonical;
  }
  throw new VehicleOutboxOperationError('Vehicle payload contains an unsupported value.');
}
async function fingerprintPayload(payload: Record<string, unknown>): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalize(cleanData(payload))));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Delivers Vehicle create/update intents; the caller owns leases and replay. Update retries use immutable per-operation receipts. */
export async function deliverVehicleMutation(firestore: Firestore, operation: VehicleOutboxOperation): Promise<VehicleMutationAcknowledgement> {
  if (operation.entityType !== 'vehicle') throw new VehicleOutboxOperationError('Vehicle adapter received a non-Vehicle operation.');
  const payload = validateOperation(operation), vehicleRef = doc(firestore, 'vehicles', operation.remoteId);
  if (operation.operationType === 'create') {
    assertCreatePayload(payload);
    return runTransaction(firestore, async (transaction) => {
      const snapshot = await transaction.get(vehicleRef);
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId !== operation.userId) throw new VehicleOutboxOperationError('Remote Vehicle belongs to another account.');
        if (existing.createOperationId === operation.operationId) return { status: 'acknowledged', revision: 1, alreadyApplied: true };
        throw new VehicleOutboxOperationError('Remote Vehicle ID already exists without this operation’s create receipt.');
      }
      transaction.set(vehicleRef, cleanData({ ...payload, createOperationId: operation.operationId, lastMutationOperationId: operation.operationId, lastMutationRevision: 1 }));
      return { status: 'acknowledged', revision: 1, alreadyApplied: false };
    });
  }
  assertUpdatePayload(payload);
  const baseRevision = operation.baseRevision;
  if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision < 0) throw new VehicleOutboxOperationError('Vehicle update requires a valid base revision.');
  const payloadFingerprint = await fingerprintPayload(payload);
  const receiptRef = doc(firestore, 'vehicles', operation.remoteId, 'mutationReceipts', operation.operationId);
  return runTransaction(firestore, async (transaction) => {
    const receiptSnapshot = await transaction.get(receiptRef), snapshot = await transaction.get(vehicleRef);
    if (receiptSnapshot.exists()) {
      const receipt = receiptSnapshot.data();
      if (receipt.userId !== operation.userId) throw new VehicleOutboxOperationError('Vehicle mutation receipt belongs to another account.');
      if (receipt.operationId !== operation.operationId || receipt.operationType !== 'update' || receipt.baseRevision !== baseRevision || receipt.revision !== baseRevision + 1 || receipt.payloadFingerprint !== payloadFingerprint) throw new VehicleOutboxOperationError('Vehicle operation ID was already used with a different immutable intent.');
      if (!snapshot.exists() || snapshot.data().userId !== operation.userId) throw new VehicleOutboxOperationError('Vehicle mutation receipt exists without its owner-scoped Vehicle aggregate.');
      return { status: 'acknowledged', revision: receipt.revision, alreadyApplied: true };
    }
    if (!snapshot.exists()) throw new VehicleOutboxOperationError('Remote Vehicle does not exist; update cannot create it.');
    const existing = snapshot.data();
    if (existing.userId !== operation.userId) throw new VehicleOutboxOperationError('Remote Vehicle belongs to another account.');
    if ((existing.lifecycle ?? 'active') !== 'active') throw new VehicleOutboxOperationError('Remote Vehicle is not active; update is blocked.');
    const currentRevision = readVehicleRevision(existing.revision);
    assertVehicleBaseRevision(baseRevision, currentRevision);
    const revision = nextVehicleRevision(currentRevision);
    transaction.update(vehicleRef, cleanData({ ...payload, revision, lastMutationOperationId: operation.operationId, lastMutationRevision: revision }));
    transaction.set(receiptRef, cleanData({ userId: operation.userId, operationId: operation.operationId, operationType: 'update', baseRevision, revision, payloadFingerprint }));
    return { status: 'acknowledged', revision, alreadyApplied: false };
  });
}
export { VehicleRevisionConflictError };