import { doc, getDocFromServer } from 'firebase/firestore';
import { mapFirestoreVehicleToLocal } from '../utils/vehicleSyncMapper';
import { auth, db } from './firebase';
import { getAuthSessionGeneration } from './authSession';
import localDb, {
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
  type LocalVehicle,
  type SyncOutboxEntry,
} from './localDb';
import { readVehicleRevision } from './vehicleRevision';

export interface VehicleConflictRebaseReview {
  operationId: string;
  remoteId: string;
  revision: number;
  /** Immutable base revision of the blocked intent shown alongside the snapshot. */
  blockedBaseRevision: number;
  snapshot: Record<string, unknown>;
  localVehicle: LocalVehicle;
}

export interface PrepareVehicleConflictRebaseOptions {
  userId: string;
  operationId: string;
  expectedSessionGeneration: number;
}

export interface CommitVehicleConflictRebaseOptions {
  userId: string;
  operationId: string;
  /** Generate once for this user-confirmed intent and reuse on an uncertain retry. */
  newOperationId: string;
  /** User-confirmed Firestore-shaped partial Vehicle update. */
  newPayload: Record<string, unknown>;
  /** Revision displayed during Prepare; Commit re-reads the server and requires equality. */
  reviewedRevision: number;
  /** Original blocked operation base captured by Prepare; guards against changed local intent. */
  expectedBlockedBaseRevision: number;
  expectedSessionGeneration: number;
  now?: Date;
}

export type VehicleConflictRebaseResult =
  | {
      status: 'rebased' | 'already-rebased';
      previousOperation: SyncOutboxEntry;
      operation: SyncOutboxEntry;
      localVehicle: LocalVehicle;
      remoteRevision: number;
    };

function assertCurrentSession(expectedGeneration: number, userId: string): void {
  if (
    !Number.isSafeInteger(expectedGeneration) ||
    getAuthSessionGeneration() !== expectedGeneration ||
    auth.currentUser?.uid !== userId
  ) {
    throw new Error('Vehicle conflict Rebase was fenced by an auth session change.');
  }
}

function isValidOperationId(value: string): boolean {
  return value.trim().length > 0 && value.length <= 128 && !value.includes('/');
}

function assertReplacementPayload(payload: Record<string, unknown>, userId: string): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Vehicle Rebase requires a confirmed object payload.');
  }
  if (payload.userId !== userId) {
    throw new Error('Vehicle Rebase payload owner does not match the authenticated account.');
  }
  const reserved = [
    'revision',
    'lifecycle',
    'createOperationId',
    'lastMutationOperationId',
    'lastMutationRevision',
    'deleteOperationId',
    'deleteRequestedAt',
  ];
  if (reserved.some((key) => key in payload)) {
    throw new Error('Vehicle Rebase payload contains reserved sync metadata.');
  }
  // Validate the complete nested value tree before it is fingerprinted or persisted.
  // This rejects non-finite numbers, invalid Dates, unsupported prototypes and invalid timestamps.
  canonicalize(payload);
}

function canonicalize(value: unknown): unknown {
  if (value === undefined) return { $undefined: true };
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Vehicle Rebase payload contains a non-finite number.');
    return value;
  }
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error('Vehicle Rebase payload contains an invalid Date.');
    return { $date: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object') {
    const timestamp = value as { toDate?: () => Date };
    if (typeof timestamp.toDate === 'function') {
      const date = timestamp.toDate();
      if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
        throw new Error('Vehicle Rebase payload contains an invalid timestamp.');
      }
      return { $date: date.toISOString() };
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Vehicle Rebase payload contains an unsupported object type.');
    }
    const record = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) normalized[key] = canonicalize(record[key]);
    return normalized;
  }
  throw new Error('Vehicle Rebase payload contains an unsupported value.');
}

function sameIntent(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}

function assertOperationCanResolve(operation: SyncOutboxEntry, userId: string): void {
  if (operation.userId !== userId) {
    throw new Error('Vehicle conflict operation does not belong to this account.');
  }
  if (operation.entityType !== 'vehicle' || operation.operationType !== 'update') {
    throw new Error('Only blocked Vehicle update operations can be rebased.');
  }
  if (operation.status !== 'blocked') {
    throw new Error('Only a blocked Vehicle operation can be rebased.');
  }
  if (operation.claimToken || operation.claimedAt || operation.leaseExpiresAt) {
    throw new Error('Blocked Vehicle operation still has active claim metadata.');
  }
  if (
    operation.baseRevision === undefined ||
    !Number.isSafeInteger(operation.baseRevision) ||
    operation.baseRevision < 0
  ) {
    throw new Error('Blocked Vehicle operation has no valid base revision.');
  }
  if (!operation.remoteId.trim() || !operation.localId.trim()) {
    throw new Error('Blocked Vehicle operation has no stable local/remote identity.');
  }
}

async function readBlockedOperation(
  userId: string,
  operationId: string,
  expectedSessionGeneration: number,
): Promise<SyncOutboxEntry> {
  assertCurrentSession(expectedSessionGeneration, userId);
  const operation = await syncOutboxTable.where('operationId').equals(operationId).first();
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!operation) throw new Error('Vehicle conflict operation does not belong to this account.');
  assertOperationCanResolve(operation, userId);
  return operation;
}

function assertAuthoritativeSnapshot(
  snapshot: { id: string; data: Record<string, unknown> },
  operation: SyncOutboxEntry,
  userId: string,
): number {
  if (snapshot.id !== operation.remoteId) {
    throw new Error('Authoritative Vehicle snapshot does not match the blocked operation identity.');
  }
  if (snapshot.data.userId !== userId) {
    throw new Error('The authoritative Vehicle belongs to another account.');
  }
  if ((snapshot.data.lifecycle ?? 'active') !== 'active') {
    throw new Error('Cannot Rebase while remote Vehicle deletion is in progress.');
  }
  if (typeof snapshot.data.nickname !== 'string' || !snapshot.data.nickname.trim()) {
    throw new Error('Authoritative Vehicle snapshot is malformed.');
  }
  if (snapshot.data.model !== undefined && typeof snapshot.data.model !== 'string') {
    throw new Error('Authoritative Vehicle snapshot is malformed.');
  }
  return readVehicleRevision(snapshot.data.revision);
}

/**
 * Phase 1: fetch and return the exact server snapshot the caller must show for
 * explicit user review. This function never writes to IndexedDB.
 */
export async function prepareVehicleConflictRebase({
  userId,
  operationId,
  expectedSessionGeneration,
}: PrepareVehicleConflictRebaseOptions): Promise<VehicleConflictRebaseReview> {
  if (!userId.trim() || !operationId.trim()) {
    throw new Error('Vehicle Rebase requires an account ID and operation ID.');
  }
  assertCurrentSession(expectedSessionGeneration, userId);
  const operation = await readBlockedOperation(userId, operationId, expectedSessionGeneration);

  const identity = await syncIdentityMapTable
    .where('[userId+entityType+remoteId]')
    .equals([userId, 'vehicle', operation.remoteId])
    .first();
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!identity || identity.localId !== operation.localId || identity.remoteDeleted) {
    throw new Error('Vehicle conflict operation has no matching active local identity.');
  }
  const localId = Number(identity.localId);
  if (!Number.isSafeInteger(localId) || localId <= 0 || String(localId) !== identity.localId) {
    throw new Error('Vehicle identity contains an invalid local ID.');
  }
  const localVehicle = await vehiclesTable.get(localId);
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!localVehicle || (localVehicle.userId ?? 'local') !== userId) {
    throw new Error('Vehicle conflict operation has no matching account-owned local row.');
  }
  if (localVehicle.lifecycle === 'deleting') {
    throw new Error('Cannot Rebase a locally deleting Vehicle.');
  }

  const snapshot = await getDocFromServer(doc(db, 'vehicles', operation.remoteId));
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!snapshot.exists()) {
    throw new Error('The authoritative Vehicle no longer exists; Rebase requires explicit deletion reconciliation.');
  }
  const data = snapshot.data();
  const revision = assertAuthoritativeSnapshot({ id: snapshot.id, data }, operation, userId);
  if (revision <= operation.baseRevision!) {
    throw new Error('Authoritative Vehicle revision has not advanced beyond the blocked operation.');
  }
  if (identity.remoteRevision !== undefined && revision < identity.remoteRevision) {
    throw new Error('Authoritative Vehicle snapshot is older than the local identity watermark.');
  }
  if (revision < (localVehicle.syncRevision ?? 0)) {
    throw new Error('Authoritative Vehicle snapshot is older than the local Vehicle revision.');
  }

  return {
    operationId,
    remoteId: snapshot.id,
    revision,
    blockedBaseRevision: operation.baseRevision!,
    snapshot: data,
    localVehicle,
  };
}

function assertReplacementMatches(
  previous: SyncOutboxEntry,
  replacement: SyncOutboxEntry | undefined,
  options: CommitVehicleConflictRebaseOptions,
): asserts replacement is SyncOutboxEntry {
  if (
    !replacement ||
    replacement.operationId !== options.newOperationId ||
    replacement.userId !== options.userId ||
    replacement.entityType !== 'vehicle' ||
    replacement.operationType !== 'update' ||
    replacement.localId !== previous.localId ||
    replacement.remoteId !== previous.remoteId ||
    previous.baseRevision !== options.expectedBlockedBaseRevision ||
    replacement.baseRevision !== options.reviewedRevision ||
    !sameIntent(replacement.payload, options.newPayload) ||
    !sameIntent(replacement.dependsOnOperationIds ?? [], previous.dependsOnOperationIds ?? [])
  ) {
    throw new Error('Previously rebased Vehicle operation is missing or uses a different immutable intent.');
  }
}

function assertNoUnresolvedDependencies(
  previous: SyncOutboxEntry,
  accountOperations: SyncOutboxEntry[],
): void {
  const byId = new Map(accountOperations.map((entry) => [entry.operationId, entry]));
  for (const dependencyId of previous.dependsOnOperationIds ?? []) {
    const dependency = byId.get(dependencyId);
    if (!dependency || dependency.status !== 'acknowledged') {
      throw new Error(`Cannot Rebase before dependency is acknowledged: ${dependencyId}.`);
    }
  }

  const descendants = new Set<string>();
  let frontier = [previous.operationId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const candidate of accountOperations) {
      if (
        !descendants.has(candidate.operationId) &&
        (candidate.dependsOnOperationIds ?? []).some((dependency) => frontier.includes(dependency))
      ) {
        descendants.add(candidate.operationId);
        next.push(candidate.operationId);
      }
    }
    frontier = next;
  }

  const unresolvedDescendants = accountOperations.filter((candidate) =>
    descendants.has(candidate.operationId) &&
    candidate.status !== 'acknowledged' &&
    candidate.status !== 'superseded',
  );
  if (unresolvedDescendants.length > 0) {
    throw new Error(
      `Cannot Rebase while dependent work remains unresolved: ${unresolvedDescendants.map((item) => item.operationId).join(', ')}.`,
    );
  }

  const otherVehicleWork = accountOperations.filter((candidate) =>
    candidate.operationId !== previous.operationId &&
    candidate.entityType === 'vehicle' &&
    (candidate.localId === previous.localId || candidate.remoteId === previous.remoteId) &&
    candidate.status !== 'acknowledged' &&
    candidate.status !== 'superseded',
  );
  if (otherVehicleWork.length > 0) {
    throw new Error(
      `Cannot Rebase while other Vehicle operations remain unresolved: ${otherVehicleWork.map((item) => item.operationId).join(', ')}.`,
    );
  }
}

async function findAlreadyRebased(
  previous: SyncOutboxEntry,
  options: CommitVehicleConflictRebaseOptions,
): Promise<VehicleConflictRebaseResult | null> {
  if (previous.status !== 'superseded' || previous.resolution !== 'rebase') return null;
  if (previous.supersededByOperationId !== options.newOperationId) {
    throw new Error('Vehicle conflict was already rebased with a different replacement operation ID.');
  }
  const replacement = await syncOutboxTable
    .where('operationId')
    .equals(options.newOperationId)
    .first();
  assertCurrentSession(options.expectedSessionGeneration, options.userId);
  assertReplacementMatches(previous, replacement, options);
  const localId = Number(previous.localId);
  if (!Number.isSafeInteger(localId) || localId <= 0 || String(localId) !== previous.localId) {
    throw new Error('Previously rebased Vehicle has an invalid local identity.');
  }
  const identity = await syncIdentityMapTable
    .where('[userId+entityType+localId]')
    .equals([options.userId, 'vehicle', previous.localId])
    .first();
  assertCurrentSession(options.expectedSessionGeneration, options.userId);
  if (!identity || identity.remoteId !== previous.remoteId || identity.remoteDeleted) {
    throw new Error('Previously rebased Vehicle identity mapping is missing or inconsistent.');
  }
  const localVehicle = await vehiclesTable.get(localId);
  assertCurrentSession(options.expectedSessionGeneration, options.userId);
  if (!localVehicle || (localVehicle.userId ?? 'local') !== options.userId) {
    throw new Error('Previously rebased Vehicle local row is missing or belongs to another account.');
  }
  return {
    status: 'already-rebased',
    previousOperation: previous,
    operation: replacement,
    localVehicle,
    remoteRevision: replacement.baseRevision!,
  };
}

/**
 * Atomic local commit shared by the coordinator and real-IndexedDB tests.
 * It performs no network I/O: the caller must pass the exact server snapshot
 * whose revision was just re-read and compared with the user's reviewed revision.
 */
export async function commitConfirmedVehicleConflictRebase(
  options: CommitVehicleConflictRebaseOptions,
  snapshot: { id: string; data: Record<string, unknown> },
): Promise<VehicleConflictRebaseResult> {
  const {
    userId,
    operationId,
    newOperationId,
    newPayload,
    reviewedRevision,
    expectedSessionGeneration,
    now = new Date(),
  } = options;
  if (!userId.trim() || !operationId.trim()) {
    throw new Error('Vehicle Rebase requires an account ID and operation ID.');
  }
  if (!isValidOperationId(newOperationId) || newOperationId === operationId) {
    throw new Error('Vehicle Rebase requires a distinct valid replacement operation ID.');
  }
  assertReplacementPayload(newPayload, userId);
  if (!Number.isSafeInteger(reviewedRevision) || reviewedRevision < 1) {
    throw new Error('Vehicle Rebase requires a valid reviewed server revision.');
  }
  if (!Number.isSafeInteger(options.expectedBlockedBaseRevision) || options.expectedBlockedBaseRevision < 0) {
    throw new Error('Vehicle Rebase requires the original blocked operation base revision from Prepare.');
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Vehicle Rebase requires a valid timestamp.');
  }
  assertCurrentSession(expectedSessionGeneration, userId);

  const snapshotRevision = assertAuthoritativeSnapshot(snapshot, {
    operationId,
    userId,
    entityType: 'vehicle',
    operationType: 'update',
    remoteId: snapshot.id,
    localId: 'pending',
    baseRevision: 0,
    status: 'blocked',
    attemptCount: 0,
    payload: {},
    createdAt: now,
  }, userId);
  if (snapshotRevision !== reviewedRevision) {
    throw new Error('Vehicle changed after review; fetch the newer snapshot and ask the user to review again.');
  }

  return localDb.transaction(
    'rw',
    [vehiclesTable, syncIdentityMapTable, syncOutboxTable],
    async () => {
      assertCurrentSession(expectedSessionGeneration, userId);
      const previous = await syncOutboxTable.where('operationId').equals(operationId).first();
      assertCurrentSession(expectedSessionGeneration, userId);
      if (!previous || previous.userId !== userId) {
        throw new Error('Vehicle conflict operation does not belong to this account.');
      }
      if (snapshot.id !== previous.remoteId) {
        throw new Error('Authoritative Vehicle snapshot does not match the blocked operation identity.');
      }
      if (previous.baseRevision !== options.expectedBlockedBaseRevision) {
        throw new Error('Blocked Vehicle intent changed after review; prepare the conflict again.');
      }

      if (previous.status === 'superseded' && previous.resolution === 'rebase') {
        const already = await findAlreadyRebased(previous, options);
        if (!already) throw new Error('Previously rebased Vehicle operation is inconsistent.');
        return already;
      }
      assertOperationCanResolve(previous, userId);
      if (snapshotRevision <= previous.baseRevision!) {
        throw new Error('Authoritative Vehicle revision has not advanced beyond the blocked operation.');
      }

      const identity = await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([userId, 'vehicle', previous.remoteId])
        .first();
      assertCurrentSession(expectedSessionGeneration, userId);
      if (!identity || identity.localId !== previous.localId || identity.remoteDeleted) {
        throw new Error('Vehicle conflict operation has no matching active local identity.');
      }
      const localId = Number(identity.localId);
      if (!Number.isSafeInteger(localId) || localId <= 0 || String(localId) !== identity.localId) {
        throw new Error('Vehicle identity contains an invalid local ID.');
      }
      const localVehicle = await vehiclesTable.get(localId);
      assertCurrentSession(expectedSessionGeneration, userId);
      if (!localVehicle || (localVehicle.userId ?? 'local') !== userId) {
        throw new Error('Vehicle conflict operation has no matching account-owned local row.');
      }
      if (localVehicle.lifecycle === 'deleting') {
        throw new Error('Cannot Rebase a locally deleting Vehicle.');
      }
      if (identity.remoteRevision !== undefined && snapshotRevision < identity.remoteRevision) {
        throw new Error('Authoritative Vehicle snapshot is older than the local identity watermark.');
      }
      if (snapshotRevision < (localVehicle.syncRevision ?? 0)) {
        throw new Error('Authoritative Vehicle snapshot is older than the local Vehicle revision.');
      }

      const accountOperations = await syncOutboxTable.where('userId').equals(userId).toArray();
      assertCurrentSession(expectedSessionGeneration, userId);
      assertNoUnresolvedDependencies(previous, accountOperations);

      if (typeof previous.sequence !== 'number') {
        throw new Error('Vehicle conflict operation is missing its durable sequence.');
      }
      const existingReplacement = await syncOutboxTable
        .where('operationId')
        .equals(newOperationId)
        .first();
      if (existingReplacement) {
        throw new Error('New Vehicle Rebase operation ID already exists.');
      }

      const identities = await syncIdentityMapTable.where('userId').equals(userId).toArray();
      const reminderTypeIdMap = new Map(
        identities
          .filter((item) => item.entityType === 'reminderType')
          .map((item) => [item.remoteId, item.localId]),
      );
      const mergedRemoteData: Record<string, unknown> = { ...snapshot.data };
      for (const [key, value] of Object.entries(newPayload)) {
        if (value !== undefined) mergedRemoteData[key] = value;
      }
      mergedRemoteData.userId = userId;
      mergedRemoteData.revision = reviewedRevision;
      mergedRemoteData.lifecycle = 'active';
      const optimisticVehicle = mapFirestoreVehicleToLocal(
        mergedRemoteData,
        userId,
        reminderTypeIdMap,
        now,
      );

      const replacement: SyncOutboxEntry = {
        operationId: newOperationId,
        userId,
        entityType: 'vehicle',
        localId: previous.localId,
        remoteId: previous.remoteId,
        operationType: 'update',
        payload: { ...newPayload },
        baseRevision: reviewedRevision,
        dependsOnOperationIds: [...(previous.dependsOnOperationIds ?? [])],
        createdAt: new Date(now.getTime()),
        status: 'pending',
        attemptCount: 0,
      };

      assertCurrentSession(expectedSessionGeneration, userId);
      await syncOutboxTable.add(replacement);
      assertCurrentSession(expectedSessionGeneration, userId);
      await syncOutboxTable.update(previous.sequence, {
        status: 'superseded',
        supersededByOperationId: newOperationId,
        resolution: 'rebase',
        resolvedAt: new Date(now.getTime()),
        nextAttemptAt: undefined,
        claimToken: undefined,
        claimedAt: undefined,
        leaseExpiresAt: undefined,
      });
      assertCurrentSession(expectedSessionGeneration, userId);
      await vehiclesTable.update(localId, optimisticVehicle as Partial<LocalVehicle>);
      assertCurrentSession(expectedSessionGeneration, userId);
      if (typeof identity.id !== 'number') {
        throw new Error('Vehicle identity is missing its durable local key.');
      }
      await syncIdentityMapTable.update(identity.id, {
        remoteRevision: reviewedRevision,
        remoteDeleted: false,
        updatedAt: new Date(now.getTime()),
      });
      assertCurrentSession(expectedSessionGeneration, userId);

      return {
        status: 'rebased',
        previousOperation: {
          ...previous,
          status: 'superseded',
          supersededByOperationId: newOperationId,
          resolution: 'rebase',
          resolvedAt: new Date(now.getTime()),
          nextAttemptAt: undefined,
          claimToken: undefined,
          claimedAt: undefined,
          leaseExpiresAt: undefined,
        },
        operation: replacement,
        localVehicle: { ...localVehicle, ...optimisticVehicle, id: localId },
        remoteRevision: reviewedRevision,
      };
    },
  );
}

/**
 * Phase 2: called only after the caller has shown the Prepare result and
 * obtained explicit user confirmation. The server is re-read immediately
 * before the atomic Dexie commit; a changed revision requires a fresh review.
 */
export async function commitVehicleConflictRebase(
  options: CommitVehicleConflictRebaseOptions,
): Promise<VehicleConflictRebaseResult> {
  const { userId, operationId, newOperationId, newPayload, reviewedRevision, expectedSessionGeneration } = options;
  if (!userId.trim() || !operationId.trim()) {
    throw new Error('Vehicle Rebase requires an account ID and operation ID.');
  }
  if (!isValidOperationId(newOperationId) || newOperationId === operationId) {
    throw new Error('Vehicle Rebase requires a distinct valid replacement operation ID.');
  }
  assertReplacementPayload(newPayload, userId);
  if (!Number.isSafeInteger(reviewedRevision) || reviewedRevision < 1) {
    throw new Error('Vehicle Rebase requires a valid reviewed server revision.');
  }
  if (!Number.isSafeInteger(options.expectedBlockedBaseRevision) || options.expectedBlockedBaseRevision < 0) {
    throw new Error('Vehicle Rebase requires the original blocked operation base revision from Prepare.');
  }
  if (options.now !== undefined && (
    !(options.now instanceof Date) || !Number.isFinite(options.now.getTime())
  )) {
    throw new Error('Vehicle Rebase requires a valid timestamp.');
  }
  assertCurrentSession(expectedSessionGeneration, userId);

  const previous = await syncOutboxTable.where('operationId').equals(operationId).first();
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!previous || previous.userId !== userId) {
    throw new Error('Vehicle conflict operation does not belong to this account.');
  }
  if (previous.baseRevision !== options.expectedBlockedBaseRevision) {
    throw new Error('Blocked Vehicle intent changed after review; prepare the conflict again.');
  }
  if (previous.status === 'superseded' && previous.resolution === 'rebase') {
    const already = await findAlreadyRebased(previous, options);
    if (!already) throw new Error('Previously rebased Vehicle operation is inconsistent.');
    return already;
  }
  assertOperationCanResolve(previous, userId);

  const snapshot = await getDocFromServer(doc(db, 'vehicles', previous.remoteId));
  assertCurrentSession(expectedSessionGeneration, userId);
  if (!snapshot.exists()) {
    throw new Error('The authoritative Vehicle no longer exists; Rebase requires explicit deletion reconciliation.');
  }
  const data = snapshot.data();
  const revision = assertAuthoritativeSnapshot({ id: snapshot.id, data }, previous, userId);
  if (revision !== reviewedRevision) {
    throw new Error('Vehicle changed after review; fetch the newer snapshot and ask the user to review again.');
  }

  return commitConfirmedVehicleConflictRebase(
    options,
    { id: snapshot.id, data },
  );
}
