import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockDoc, mockGetDocFromServer } = vi.hoisted(() => ({
  mockDoc: vi.fn((..._args: unknown[]) => ({ path: 'vehicles/remote-vehicle-17' })),
  mockGetDocFromServer: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: (...args: unknown[]) => mockDoc(...args),
  getDocFromServer: (...args: unknown[]) => mockGetDocFromServer(...args),
}));
vi.mock('./firebase', () => ({ db: {}, auth: { currentUser: { uid: 'rebase-account' } } }));

import {
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
  type SyncOutboxEntry,
} from './localDb';
import { advanceAuthSessionGeneration, getAuthSessionGeneration } from './authSession';
import {
  commitConfirmedVehicleConflictRebase,
  commitVehicleConflictRebase,
  prepareVehicleConflictRebase,
} from './vehicleConflictRebase';
import { rebaseBlockedVehicleOperation } from './vehicleConflictResolution';

const userId = 'rebase-account';
const remoteId = 'remote-vehicle-17';
const now = new Date('2026-12-31T03:00:00.000Z');
const createdAt = new Date('2024-01-01T00:00:00.000Z');

function blockedOperation(overrides: Partial<SyncOutboxEntry> = {}): SyncOutboxEntry {
  return {
    operationId: 'blocked-vehicle-operation',
    userId,
    entityType: 'vehicle',
    localId: '17',
    remoteId,
    operationType: 'update',
    payload: { userId, nickname: 'Device B stale intent' },
    baseRevision: 4,
    dependsOnOperationIds: [],
    createdAt,
    status: 'blocked',
    attemptCount: 2,
    blockedReason: 'Vehicle revision conflict: expected 4, found 5.',
    ...overrides,
  };
}

function serverSnapshot(overrides: Record<string, unknown> = {}) {
  const data = {
    userId,
    nickname: 'Authoritative cloud nickname',
    model: 'Toyota Camry',
    year: 2024,
    oilChangeIntervalKm: 5000,
    oilChangeIntervalDays: 180,
    revision: 5,
    lifecycle: 'active',
    createdAt,
    updatedAt: new Date('2026-12-31T02:00:00.000Z'),
    ...overrides,
  };
  return {
    exists: () => true,
    id: remoteId,
    data: () => data,
  };
}

async function seedBlockedOperation(overrides: Partial<SyncOutboxEntry> = {}) {
  const localId = await vehiclesTable.add({
    userId,
    nickname: 'Device B stale local value',
    model: 'Toyota Camry',
    year: 2024,
    syncRevision: 4,
    lifecycle: 'active',
    createdAt,
    updatedAt: createdAt,
  });
  await syncIdentityMapTable.add({
    userId,
    entityType: 'vehicle',
    localId: String(localId),
    remoteId,
    remoteRevision: 4,
    remoteDeleted: false,
    createdAt,
    updatedAt: createdAt,
  });
  const sequence = await syncOutboxTable.add(blockedOperation({ ...overrides, localId: String(localId) }));
  return { localId, sequence };
}

function options<T extends Record<string, unknown> = Record<string, never>>(overrides: T = {} as T) {
  return {
    userId,
    operationId: 'blocked-vehicle-operation',
    expectedSessionGeneration: getAuthSessionGeneration(),
    expectedBlockedBaseRevision: 4,
    now,
    ...overrides,
  };
}

const confirmedPayload = {
  userId,
  nickname: 'Device B confirmed intent',
  updatedAt: new Date('2026-12-31T02:30:00.000Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks preserves queued mockResolvedValueOnce/mockImplementationOnce
  // entries; reset the server-read mock so one test cannot leak into the next.
  mockGetDocFromServer.mockReset();
  mockGetDocFromServer.mockResolvedValue(serverSnapshot());
});

afterEach(async () => {
  await Promise.all([
    syncIdentityMapTable.clear(),
    syncOutboxTable.clear(),
    vehiclesTable.clear(),
  ]);
});

describe('prepareVehicleConflictRebase', () => {
  it('returns the exact authoritative server revision and account-owned local row for review', async () => {
    const { localId } = await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());

    expect(mockGetDocFromServer).toHaveBeenCalledWith({ path: `vehicles/${remoteId}` });
    expect(review).toMatchObject({
      operationId: 'blocked-vehicle-operation',
      remoteId,
      revision: 5,
      snapshot: { nickname: 'Authoritative cloud nickname', revision: 5, userId },
      localVehicle: { id: localId, nickname: 'Device B stale local value' },
    });
  });

  it('fails closed for a missing operation, foreign account, invalid operation type, or active lease', async () => {
    await expect(prepareVehicleConflictRebase(options({ operationId: 'missing' })))
      .rejects.toThrow(/does not belong to this account/);

    await seedBlockedOperation({ userId: 'another-account' });
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/does not belong to this account/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();

    await Promise.all([syncOutboxTable.clear(), syncIdentityMapTable.clear(), vehiclesTable.clear()]);
    await seedBlockedOperation({ operationType: 'create' });
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/Only blocked Vehicle update/);

    await Promise.all([syncOutboxTable.clear(), syncIdentityMapTable.clear(), vehiclesTable.clear()]);
    await seedBlockedOperation({ claimToken: 'active-lease' });
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/active claim metadata/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects missing identity/local rows and non-advancing server revisions', async () => {
    await seedBlockedOperation();
    await syncIdentityMapTable.clear();
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/matching active local identity/);

    await syncOutboxTable.clear();
    await vehiclesTable.clear();
    await seedBlockedOperation();
    await vehiclesTable.clear();
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/account-owned local row/);

    await syncOutboxTable.clear();
    await syncIdentityMapTable.clear();
    await vehiclesTable.clear();
    await seedBlockedOperation({ baseRevision: 5 });
    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ revision: 5 }));
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/has not advanced/);
  });

  it('rejects missing, foreign-owned, deleting, malformed, and stale server snapshots', async () => {
    await seedBlockedOperation();
    mockGetDocFromServer.mockResolvedValueOnce({ exists: () => false });
    await expect(prepareVehicleConflictRebase(options())).rejects.toThrow(/no longer exists/);

    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ userId: 'other-account' }));
    await expect(prepareVehicleConflictRebase(options())).rejects.toThrow(/another account/);

    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ lifecycle: 'deleting' }));
    await expect(prepareVehicleConflictRebase(options())).rejects.toThrow(/deletion is in progress/);

    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ nickname: '' }));
    await expect(prepareVehicleConflictRebase(options())).rejects.toThrow(/malformed/);

    await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', remoteId]).modify({ remoteRevision: 6 });
    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ revision: 5 }));
    await expect(prepareVehicleConflictRebase(options())).rejects.toThrow(/identity watermark/);
  });

  it('does not continue when the auth session changes during the server read', async () => {
    await seedBlockedOperation();
    const generation = getAuthSessionGeneration();
    mockGetDocFromServer.mockImplementationOnce(async () => {
      advanceAuthSessionGeneration();
      return serverSnapshot();
    });

    await expect(prepareVehicleConflictRebase(options({ expectedSessionGeneration: generation })))
      .rejects.toThrow(/fenced by an auth session change/);
  });
});

describe('commitVehicleConflictRebase', () => {
  it('re-reads the server and atomically replaces the blocked intent while materializing optimistic local state', async () => {
    const { localId, sequence } = await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());
    const result = await commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }));

    expect(mockGetDocFromServer).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      status: 'rebased',
      remoteRevision: 5,
      previousOperation: {
        operationId: 'blocked-vehicle-operation',
        status: 'superseded',
        resolution: 'rebase',
        supersededByOperationId: 'replacement-vehicle-operation',
      },
      operation: {
        operationId: 'replacement-vehicle-operation',
        baseRevision: 5,
        payload: confirmedPayload,
        status: 'pending',
        attemptCount: 0,
      },
    });
    expect(await syncOutboxTable.get(sequence)).toMatchObject({
      operationId: 'blocked-vehicle-operation',
      payload: { nickname: 'Device B stale intent' },
      baseRevision: 4,
      status: 'superseded',
      resolution: 'rebase',
    });
    expect(await syncOutboxTable.toArray()).toHaveLength(2);
    expect(await vehiclesTable.get(localId)).toMatchObject({
      nickname: 'Device B confirmed intent',
      model: 'Toyota Camry',
      syncRevision: 5,
    });
    expect(await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals([userId, 'vehicle', String(localId)]).first())
      .toMatchObject({ remoteId, remoteRevision: 5, remoteDeleted: false });
  });

  it('aborts without local writes when the server revision changes after review', async () => {
    const { localId, sequence } = await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());
    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ revision: 6 }));

    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }))).rejects.toThrow(/changed after review/);

    expect(await syncOutboxTable.get(sequence)).toMatchObject({ status: 'blocked' });
    expect(await syncOutboxTable.toArray()).toHaveLength(1);
    expect(await vehiclesTable.get(localId)).toMatchObject({
      nickname: 'Device B stale local value',
      syncRevision: 4,
    });
  });

  it('fails closed for invalid replacement IDs, reserved payload fields, wrong owner, and invalid revisions', async () => {
    await seedBlockedOperation();
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'blocked-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }))).rejects.toThrow(/distinct valid/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, revision: 99 },
      reviewedRevision: 5,
    }))).rejects.toThrow(/reserved sync metadata/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, userId: 'another-account' },
      reviewedRevision: 5,
    }))).rejects.toThrow(/payload owner/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 0,
    }))).rejects.toThrow(/valid reviewed server revision/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects unresolved prerequisites, transitive descendants, and other same-Vehicle pending work', async () => {
    await seedBlockedOperation({ dependsOnOperationIds: ['prerequisite'] });
    await syncOutboxTable.add(blockedOperation({
      operationId: 'prerequisite',
      status: 'superseded',
      dependsOnOperationIds: [],
    }));
    const review = await prepareVehicleConflictRebase(options());
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }))).rejects.toThrow(/dependency is acknowledged/);

    await syncOutboxTable.clear();
    await syncIdentityMapTable.clear();
    await vehiclesTable.clear();
    await seedBlockedOperation();
    await syncOutboxTable.add(blockedOperation({
      operationId: 'dependent-operation',
      status: 'superseded',
      dependsOnOperationIds: ['blocked-vehicle-operation'],
    }));
    await syncOutboxTable.add(blockedOperation({
      operationId: 'grandchild-operation',
      status: 'pending',
      dependsOnOperationIds: ['dependent-operation'],
    }));
    const secondReview = await prepareVehicleConflictRebase(options());
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: secondReview.revision,
    }))).rejects.toThrow(/dependent work remains unresolved/);

    await syncOutboxTable.clear();
    await syncIdentityMapTable.clear();
    await vehiclesTable.clear();
    await seedBlockedOperation();
    await syncOutboxTable.add(blockedOperation({
      operationId: 'parallel-vehicle-operation',
      status: 'pending',
      dependsOnOperationIds: [],
    }));
    const thirdReview = await prepareVehicleConflictRebase(options());
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: thirdReview.revision,
    }))).rejects.toThrow(/other Vehicle operations remain unresolved/);
  });

  it('is idempotent for the same immutable intent and rejects operation ID reuse with different intent', async () => {
    await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());
    const args = options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    });
    const first = await commitVehicleConflictRebase(args);
    const second = await commitVehicleConflictRebase(args);

    expect(first.status).toBe('rebased');
    expect(second.status).toBe('already-rebased');
    expect(await syncOutboxTable.toArray()).toHaveLength(2);

    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, nickname: 'Different intent' },
      reviewedRevision: review.revision,
    }))).rejects.toThrow(/different immutable intent/);
  });

  it('rejects a session change during server re-read without changing the blocked operation', async () => {
    const { sequence } = await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());
    const generation = getAuthSessionGeneration();
    mockGetDocFromServer.mockImplementationOnce(async () => {
      advanceAuthSessionGeneration();
      return serverSnapshot();
    });

    await expect(commitVehicleConflictRebase(options({
      expectedSessionGeneration: generation,
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }))).rejects.toThrow(/fenced by an auth session change/);
    expect(await syncOutboxTable.get(sequence)).toMatchObject({ status: 'blocked' });
  });
});


describe('Vehicle conflict Rebase validation edges', () => {
  it('rejects malformed identity keys and locally deleting Vehicles during Prepare', async () => {
    const { localId } = await seedBlockedOperation();
    await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', remoteId]).modify({ localId: 'not-a-number' });
    await syncOutboxTable.where('operationId').equals('blocked-vehicle-operation')
      .modify({ localId: 'not-a-number' });
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/invalid local ID/);

    await Promise.all([syncIdentityMapTable.clear(), syncOutboxTable.clear(), vehiclesTable.clear()]);
    const second = await seedBlockedOperation();
    await vehiclesTable.update(second.localId, { lifecycle: 'deleting' });
    await expect(prepareVehicleConflictRebase(options()))
      .rejects.toThrow(/locally deleting Vehicle/);
  });

  it('validates replacement IDs, reviewed base, timestamps, and payload shapes before network reads', async () => {
    await seedBlockedOperation();
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'invalid/id',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }))).rejects.toThrow(/distinct valid replacement operation ID/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
      expectedBlockedBaseRevision: -1,
    }))).rejects.toThrow(/original blocked operation base revision/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
      now: new Date(Number.NaN),
    }))).rejects.toThrow(/valid timestamp/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, invalidNumber: Number.POSITIVE_INFINITY },
      reviewedRevision: 5,
    }))).rejects.toThrow(/non-finite number/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, invalidDate: new Date(Number.NaN) },
      reviewedRevision: 5,
    }))).rejects.toThrow(/invalid Date/);
    class UnsupportedPayloadValue { value = 'not a plain record'; }
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, unsupported: new UnsupportedPayloadValue() },
      reviewedRevision: 5,
    }))).rejects.toThrow(/unsupported object type/);
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: { ...confirmedPayload, invalidTimestamp: { toDate: () => new Date(Number.NaN) } },
      reviewedRevision: 5,
    }))).rejects.toThrow(/invalid timestamp/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects a blocked intent changed after review and a retry with a different replacement ID', async () => {
    const { sequence } = await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());
    await syncOutboxTable.update(sequence, { baseRevision: 3 });
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }))).rejects.toThrow(/intent changed after review/i);

    await Promise.all([syncIdentityMapTable.clear(), syncOutboxTable.clear(), vehiclesTable.clear()]);
    await seedBlockedOperation();
    const secondReview = await prepareVehicleConflictRebase(options());
    await commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: secondReview.revision,
    }));
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'different-replacement-operation',
      newPayload: confirmedPayload,
      reviewedRevision: secondReview.revision,
    }))).rejects.toThrow(/already rebased with a different replacement operation ID/);
  });

  it('allows acknowledged dependent history while still rejecting parallel work by remote identity', async () => {
    await seedBlockedOperation();
    await syncOutboxTable.add(blockedOperation({
      operationId: 'acknowledged-dependent',
      status: 'acknowledged',
      dependsOnOperationIds: ['blocked-vehicle-operation'],
    }));
    const review = await prepareVehicleConflictRebase(options());
    await commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }));

    await Promise.all([syncIdentityMapTable.clear(), syncOutboxTable.clear(), vehiclesTable.clear()]);
    await seedBlockedOperation();
    await syncOutboxTable.add(blockedOperation({
      operationId: 'parallel-remote-vehicle-work',
      localId: '999',
      status: 'pending',
    }));
    const secondReview = await prepareVehicleConflictRebase(options());
    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: secondReview.revision,
    }))).rejects.toThrow(/other Vehicle operations remain unresolved/);
  });
});


const primitiveNow = new Date('2026-12-31T01:00:00.000Z');

function primitiveEntry(overrides: Partial<SyncOutboxEntry> = {}): SyncOutboxEntry {
  return {
    operationId: 'vehicle-conflict-op',
    userId: 'account-a',
    entityType: 'vehicle',
    localId: '17',
    remoteId: 'remote-vehicle-17',
    operationType: 'update',
    payload: { nickname: 'Device B intent', marker: { immutable: true } },
    baseRevision: 4,
    dependsOnOperationIds: [],
    createdAt: new Date('2026-12-30T11:00:00.000Z'),
    status: 'blocked',
    attemptCount: 2,
    blockedReason: 'Vehicle revision conflict: expected 4, found 5.',
    ...overrides,
  };
}

function primitiveRebase(overrides: Partial<Parameters<typeof rebaseBlockedVehicleOperation>[0]> = {}) {
  return rebaseBlockedVehicleOperation({
    userId: 'account-a',
    operationId: 'vehicle-conflict-op',
    newOperationId: 'vehicle-rebased-op',
    newPayload: { nickname: 'User confirmed after refresh' },
    newBaseRevision: 5,
    expectedSessionGeneration: getAuthSessionGeneration(),
    now: primitiveNow,
    ...overrides,
  });
}

describe('rebaseBlockedVehicleOperation low-level primitive', () => {
  it('creates a fresh pending intent and supersedes the old immutable intent', async () => {
    const original = primitiveEntry();
    const sequence = await syncOutboxTable.add(original);

    const result = await primitiveRebase();
    const storedOld = await syncOutboxTable.get(sequence);
    const storedNew = await syncOutboxTable.where('operationId').equals('vehicle-rebased-op').first();

    expect(result.status).toBe('rebased');
    expect(storedOld).toMatchObject({
      operationId: original.operationId,
      payload: original.payload,
      baseRevision: original.baseRevision,
      status: 'superseded',
      supersededByOperationId: 'vehicle-rebased-op',
    });
    expect(storedOld?.attemptCount).toBe(original.attemptCount);
    expect(storedOld?.blockedReason).toBe(original.blockedReason);
    expect(storedNew).toMatchObject({
      operationId: 'vehicle-rebased-op',
      userId: original.userId,
      entityType: 'vehicle',
      localId: original.localId,
      remoteId: original.remoteId,
      operationType: 'update',
      payload: { nickname: 'User confirmed after refresh' },
      baseRevision: 5,
      dependsOnOperationIds: [],
      status: 'pending',
      attemptCount: 0,
    });
  });

  it('preserves acknowledged prerequisites and returns the same replacement on retry', async () => {
    await syncOutboxTable.add(primitiveEntry({
      operationId: 'acknowledged-prerequisite',
      status: 'acknowledged',
      acknowledgedRevision: 4,
    }));
    await syncOutboxTable.add(primitiveEntry({
      dependsOnOperationIds: ['acknowledged-prerequisite'],
    }));

    const first = await primitiveRebase();
    const second = await primitiveRebase();

    expect(first.status).toBe('rebased');
    expect(second.status).toBe('already-rebased');
    expect(second.operation.operationId).toBe('vehicle-rebased-op');
    expect(second.operation.dependsOnOperationIds).toEqual(['acknowledged-prerequisite']);
    await expect(primitiveRebase({ newPayload: { nickname: 'Different intent' } }))
      .rejects.toThrow(/already used with a different intent/);
    await expect(primitiveRebase({ newBaseRevision: 6 }))
      .rejects.toThrow(/already used with a different intent/);
  });

  it('rejects stale base revisions without changing the blocked operation', async () => {
    const original = primitiveEntry();
    await syncOutboxTable.add(original);
    await expect(primitiveRebase({ newBaseRevision: 4 })).rejects.toThrow(/must be newer/);
    await expect(primitiveRebase({ newBaseRevision: 3 })).rejects.toThrow(/must be newer/);
    expect(await syncOutboxTable.toArray()).toEqual([expect.objectContaining({
      operationId: original.operationId,
      status: 'blocked',
      payload: original.payload,
    })]);
  });

  it('requires every explicit prerequisite to be acknowledged', async () => {
    await syncOutboxTable.add(primitiveEntry({
      dependsOnOperationIds: ['still-pending-prerequisite'],
    }));
    await syncOutboxTable.add(primitiveEntry({
      operationId: 'still-pending-prerequisite',
      status: 'pending',
    }));
    const before = await syncOutboxTable.toArray();

    await expect(primitiveRebase()).rejects.toThrow(/dependency is acknowledged/);
    expect(await syncOutboxTable.toArray()).toEqual(before);
  });

  it('refuses to strand unresolved transitive descendants', async () => {
    await syncOutboxTable.add(primitiveEntry());
    await syncOutboxTable.add(primitiveEntry({
      operationId: 'superseded-child',
      status: 'superseded',
      dependsOnOperationIds: ['vehicle-conflict-op'],
    }));
    await syncOutboxTable.add(primitiveEntry({
      operationId: 'pending-grandchild',
      status: 'pending',
      dependsOnOperationIds: ['superseded-child'],
    }));
    const before = await syncOutboxTable.toArray();

    await expect(primitiveRebase()).rejects.toThrow(/dependent work remains unresolved/);
    expect(await syncOutboxTable.toArray()).toEqual(before);
  });

  it('fails closed after an auth session change', async () => {
    const original = primitiveEntry();
    await syncOutboxTable.add(original);
    const staleGeneration = getAuthSessionGeneration();
    advanceAuthSessionGeneration();

    await expect(primitiveRebase({ expectedSessionGeneration: staleGeneration }))
      .rejects.toThrow(/fenced by an auth session change/);
    expect(await syncOutboxTable.toArray()).toMatchObject([
      { operationId: original.operationId, status: 'blocked' },
    ]);
  });

  it('rejects a reused replacement ID and non-update Vehicle operations', async () => {
    await syncOutboxTable.add(primitiveEntry());
    await syncOutboxTable.add(primitiveEntry({ operationId: 'vehicle-rebased-op', status: 'pending' }));
    await expect(primitiveRebase()).rejects.toThrow(/New Vehicle rebase operation ID already exists/);

    await Promise.all([syncOutboxTable.clear(), syncIdentityMapTable.clear(), vehiclesTable.clear()]);
    await syncOutboxTable.add(primitiveEntry({ operationType: 'delete' }));
    await expect(primitiveRebase()).rejects.toThrow(/Only blocked Vehicle update operations/);
  });
});


describe('Vehicle conflict Rebase coordinator guard branches', () => {
  it('rejects a replacement operation ID already present in the outbox and preserves the blocked intent', async () => {
    const { sequence, localId } = await seedBlockedOperation();
    await syncOutboxTable.add(blockedOperation({
      operationId: 'replacement-vehicle-operation',
      entityType: 'maintenanceRecord',
      localId: 'maintenance-record-1',
      remoteId: 'remote-maintenance-record-1',
      status: 'pending',
      baseRevision: 5,
      payload: { userId, nickname: 'An unrelated existing operation' },
    }));

    await expect(commitConfirmedVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }), {
      id: remoteId,
      data: serverSnapshot().data(),
    })).rejects.toThrow(/operation ID already exists/);

    expect(await syncOutboxTable.get(sequence)).toMatchObject({
      status: 'blocked',
      payload: { nickname: 'Device B stale intent' },
      baseRevision: 4,
    });
    expect(await vehiclesTable.get(localId)).toMatchObject({
      nickname: 'Device B stale local value',
      syncRevision: 4,
    });
    expect(await syncOutboxTable.where('operationId')
      .equals('replacement-vehicle-operation').first()).toMatchObject({
      status: 'pending',
      payload: { nickname: 'An unrelated existing operation' },
    });
  });

  it('rejects a foreign-owned operation during Commit before reading Firestore', async () => {
    await seedBlockedOperation({ userId: 'another-account' });

    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }))).rejects.toThrow(/does not belong to this account/);

    expect(mockGetDocFromServer).not.toHaveBeenCalled();
    expect(await syncOutboxTable.toArray()).toHaveLength(1);
  });

  it('maps canonical reminder-type IDs to local Dexie IDs when materializing the Vehicle snapshot', async () => {
    const { localId } = await seedBlockedOperation();
    await syncIdentityMapTable.add({
      userId,
      entityType: 'reminderType',
      localId: 'reminder-type-local-1',
      remoteId: 'reminder-type-remote-1',
      remoteDeleted: false,
      createdAt,
      updatedAt: createdAt,
    });
    mockGetDocFromServer.mockResolvedValue(serverSnapshot({
      reminderIntervals: {
        'reminder-type-remote-1': { km: 6000, days: 210 },
      },
    }));

    const review = await prepareVehicleConflictRebase(options());
    const result = await commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }));

    expect(result.localVehicle).toMatchObject({
      id: localId,
      reminderIntervals: {
        'reminder-type-local-1': { km: 6000, days: 210 },
      },
    });
  });

  it('rejects blank account and operation identifiers before touching storage', async () => {
    await expect(prepareVehicleConflictRebase(options({ userId: ' ' })))
      .rejects.toThrow(/account ID and operation ID/);
    await expect(prepareVehicleConflictRebase(options({ operationId: ' ' })))
      .rejects.toThrow(/account ID and operation ID/);
    await expect(commitVehicleConflictRebase(options({
      userId: ' ',
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }))).rejects.toThrow(/account ID and operation ID/);
    await expect(commitVehicleConflictRebase(options({
      operationId: ' ',
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }))).rejects.toThrow(/account ID and operation ID/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects a missing authoritative Vehicle during Commit without local mutation', async () => {
    const { localId, sequence } = await seedBlockedOperation();
    const review = await prepareVehicleConflictRebase(options());
    mockGetDocFromServer.mockResolvedValueOnce({
      exists: () => false,
      id: remoteId,
      data: () => undefined,
    });

    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: review.revision,
    }))).rejects.toThrow(/no longer exists/);

    expect(await syncOutboxTable.get(sequence)).toMatchObject({ status: 'blocked' });
    expect(await syncOutboxTable.toArray()).toHaveLength(1);
    expect(await vehiclesTable.get(localId)).toMatchObject({
      nickname: 'Device B stale local value',
      syncRevision: 4,
    });
  });

  it('rejects an operation removed while the authoritative snapshot is being fetched', async () => {
    const { localId } = await seedBlockedOperation();
    mockGetDocFromServer.mockImplementationOnce(async () => {
      await syncOutboxTable.clear();
      return serverSnapshot();
    });

    await expect(commitVehicleConflictRebase(options({
      newOperationId: 'replacement-vehicle-operation',
      newPayload: confirmedPayload,
      reviewedRevision: 5,
    }))).rejects.toThrow(/does not belong to this account/);
    expect(await syncOutboxTable.toArray()).toHaveLength(0);
    expect(await vehiclesTable.get(localId)).toMatchObject({ syncRevision: 4 });
  });
});
