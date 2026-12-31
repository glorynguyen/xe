import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockDoc, mockGetDocFromServer } = vi.hoisted(() => ({
  mockDoc: vi.fn((..._args: unknown[]) => ({ path: 'vehicles/remote-vehicle-17' })),
  mockGetDocFromServer: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: (...args: unknown[]) => mockDoc(...args),
  getDocFromServer: (...args: unknown[]) => mockGetDocFromServer(...args),
}));
vi.mock('./firebase', () => ({ db: {}, auth: { currentUser: { uid: 'discard-account' } } }));

import {
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
  type SyncOutboxEntry,
} from './localDb';
import { advanceAuthSessionGeneration, getAuthSessionGeneration } from './authSession';
import { discardBlockedVehicleOperation } from './vehicleConflictDiscard';

const userId = 'discard-account';
const remoteId = 'remote-vehicle-17';
const now = new Date('2026-12-31T02:00:00.000Z');
const createdAt = new Date('2024-01-01T00:00:00.000Z');

function blockedOperation(overrides: Partial<SyncOutboxEntry> = {}): SyncOutboxEntry {
  return {
    operationId: 'discard-vehicle-operation',
    userId,
    entityType: 'vehicle',
    localId: '17',
    remoteId,
    operationType: 'update',
    payload: { nickname: 'Local blocked intent', nested: { immutable: true } },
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
    revision: 5,
    lifecycle: 'active',
    createdAt,
    updatedAt: new Date('2026-12-31T01:00:00.000Z'),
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
    nickname: 'Device B local value',
    model: 'Toyota Camry',
    year: 2024,
    syncRevision: 4,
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

beforeEach(() => {
  vi.clearAllMocks();
  mockGetDocFromServer.mockResolvedValue(serverSnapshot());
});

afterEach(async () => {
  await Promise.all([
    syncIdentityMapTable.clear(),
    syncOutboxTable.clear(),
    vehiclesTable.clear(),
  ]);
});

describe('discardBlockedVehicleOperation', () => {
  it('fails closed when the operation is missing or belongs to another account', async () => {
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'missing-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/does not belong to this account/);

    await seedBlockedOperation({ userId: 'another-account' });
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/does not belong to this account/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects non-Vehicle and non-update operations before contacting Firestore', async () => {
    const { sequence } = await seedBlockedOperation({ entityType: 'maintenanceRecord' });
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/Only Vehicle update conflicts/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');

    await syncOutboxTable.update(sequence, { entityType: 'vehicle', operationType: 'create' });
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/Only Vehicle update conflicts/);
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects operations that are neither blocked nor already discarded', async () => {
    const { sequence } = await seedBlockedOperation({ status: 'pending' });
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/Only a blocked Vehicle operation/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('pending');
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('rejects active lease metadata on a blocked operation', async () => {
    const { sequence } = await seedBlockedOperation({ claimToken: 'active-lease' });
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/active claim metadata/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('requires an authoritative server Vehicle to exist', async () => {
    const { sequence } = await seedBlockedOperation();
    mockGetDocFromServer.mockResolvedValueOnce({ exists: () => false });
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/no longer exists/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
  });

  it('fetches the server snapshot and atomically supersedes intent while materializing it', async () => {
    const { localId, sequence } = await seedBlockedOperation();
    const original = await syncOutboxTable.get(sequence);
    const result = await discardBlockedVehicleOperation({
      userId,
      operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(),
      now,
    });

    expect(mockGetDocFromServer).toHaveBeenCalledWith({ path: `vehicles/${remoteId}` });
    expect(result).toMatchObject({
      status: 'discarded',
      operationId: 'discard-vehicle-operation',
      remoteId,
      remoteRevision: 5,
      materialization: { updated: 1, skippedStale: 0, skippedPending: 0 },
    });
    expect(await vehiclesTable.get(localId)).toMatchObject({
      nickname: 'Authoritative cloud nickname',
      syncRevision: 5,
    });
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'vehicle', String(localId)])
      .first();
    expect(identity).toMatchObject({ remoteId, remoteRevision: 5, remoteDeleted: false });
    expect(await syncOutboxTable.get(sequence)).toMatchObject({
      operationId: original?.operationId,
      payload: original?.payload,
      baseRevision: 4,
      status: 'superseded',
      resolution: 'discard',
      resolvedAt: now,
    });
  });

  it('is idempotent and refreshes from a newer server snapshot on repeated Discard', async () => {
    const { localId, sequence } = await seedBlockedOperation();
    await discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    });
    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({
      nickname: 'Newer cloud nickname',
      revision: 6,
      updatedAt: new Date('2026-12-31T01:30:00.000Z'),
    }));

    const repeated = await discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    });

    expect(repeated.status).toBe('already-discarded');
    expect(repeated.remoteRevision).toBe(6);
    expect((await vehiclesTable.get(localId))?.nickname).toBe('Newer cloud nickname');
    expect((await syncOutboxTable.get(sequence))?.status).toBe('superseded');
    expect(await syncOutboxTable.toArray()).toHaveLength(1);
  });

  it('re-reads after commit to catch a newer snapshot skipped by the listener during conflict', async () => {
    const { localId } = await seedBlockedOperation();
    mockGetDocFromServer
      .mockResolvedValueOnce(serverSnapshot())
      .mockResolvedValueOnce(serverSnapshot({
        nickname: 'Newer update that arrived during Discard',
        revision: 6,
        updatedAt: new Date('2026-12-31T01:30:00.000Z'),
      }));

    const result = await discardBlockedVehicleOperation({
      userId,
      operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(),
      now,
    });

    expect(result.remoteRevision).toBe(6);
    expect((await vehiclesTable.get(localId))).toMatchObject({
      nickname: 'Newer update that arrived during Discard',
      syncRevision: 6,
    });
  });

  it('requires the requested account to match the current Firebase principal', async () => {
    const { sequence } = await seedBlockedOperation();
    await expect(discardBlockedVehicleOperation({
      userId: 'another-account',
      operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(),
      now,
    })).rejects.toThrow(/fenced by an auth session change/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
  });

  it('does not change local state when the session changes during the server read', async () => {
    const { sequence } = await seedBlockedOperation();
    const generation = getAuthSessionGeneration();
    mockGetDocFromServer.mockImplementationOnce(async () => {
      advanceAuthSessionGeneration();
      return serverSnapshot();
    });

    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: generation, now,
    })).rejects.toThrow(/fenced by an auth session change/);

    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
  });

  it('rejects a server snapshot older than the blocked operation base before writing', async () => {
    const { sequence } = await seedBlockedOperation({ baseRevision: 7 });
    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ revision: 6 }));

    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/older than the blocked operation base revision/);

    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
  });

  it('fails closed for a foreign owner or a deleting remote Vehicle', async () => {
    const { sequence } = await seedBlockedOperation();
    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ userId: 'other-account' }));
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/another account/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');

    mockGetDocFromServer.mockResolvedValueOnce(serverSnapshot({ lifecycle: 'deleting' }));
    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/remote deletion is in progress/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
  });

  it('does not discard while a transitive dependent operation is unresolved', async () => {
    const { sequence } = await seedBlockedOperation();
    await syncOutboxTable.add(blockedOperation({
      operationId: 'dependent-operation',
      status: 'superseded',
      dependsOnOperationIds: ['discard-vehicle-operation'],
    }));
    await syncOutboxTable.add(blockedOperation({
      operationId: 'grandchild-operation',
      status: 'pending',
      dependsOnOperationIds: ['dependent-operation'],
    }));

    await expect(discardBlockedVehicleOperation({
      userId, operationId: 'discard-vehicle-operation',
      expectedSessionGeneration: getAuthSessionGeneration(), now,
    })).rejects.toThrow(/dependent work remains unresolved/);
    expect((await syncOutboxTable.get(sequence))?.status).toBe('blocked');
  });
});
