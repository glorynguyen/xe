import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'collection-ref'),
  query: vi.fn(() => 'query-ref'),
  where: vi.fn(() => 'where-constraint'),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
}));

vi.mock('../firebase', () => ({ db: {} }));

import { FirestoreReminderTypeSnapshotProvider } from './FirestoreReminderTypeProvider';
import { advanceAuthSessionGeneration } from '../authSession';
import { materializeVehicleSnapshot } from '../vehicleSnapshotReconciliation';
import {
  reminderTypesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from '../localDb';

describe('FirestoreReminderTypeSnapshotProvider', () => {
  let provider: FirestoreReminderTypeSnapshotProvider;

  beforeEach(async () => {
    vi.clearAllMocks();
    advanceAuthSessionGeneration();
    await Promise.all([
      reminderTypesTable.clear(),
      syncIdentityMapTable.clear(),
      syncOutboxTable.clear(),
      vehiclesTable.clear(),
    ]);
    provider = new FirestoreReminderTypeSnapshotProvider('user123');
  });

  test('requires an authenticated owner', () => {
    expect(() => new FirestoreReminderTypeSnapshotProvider('')).toThrow(
      'FirestoreReminderTypeSnapshotProvider requires a user ID.',
    );
  });

  test('subscribes to server snapshots and returns an unsubscribe function', async () => {
    const stop = vi.fn();
    mockOnSnapshot.mockReturnValue(stop);

    const unsubscribe = provider.subscribeRemoteSnapshots();

    await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    unsubscribe();
    expect(stop).toHaveBeenCalledOnce();
  });

  test('ignores cache-only snapshots', async () => {
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: true },
        docs: [{ id: 'cached-type', data: () => ({ name: 'Cached', userId: 'user123' }) }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    await Promise.resolve();

    expect(await syncIdentityMapTable.toArray()).toHaveLength(0);
    expect(await reminderTypesTable.toArray()).toHaveLength(0);
  });

  test('materializes server snapshots into Dexie using the local identity', async () => {
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await vehiclesTable.add({
      userId: 'user123',
      nickname: 'Test vehicle',
      createdAt: new Date(),
      updatedAt: new Date(),
      reminderIntervals: { 'remote-brakes': { km: 12000 } },
    });

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({
            name: 'Brake Pads',
            icon: '⚙️',
            userId: 'user123',
            defaultIntervalKm: 12000,
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('local-brakes')).toEqual(
        expect.objectContaining({
          id: 'local-brakes',
          userId: 'user123',
          name: 'Brake Pads',
          isCustom: true,
        }),
      );
    });

    const [vehicle] = await vehiclesTable.where('userId').equals('user123').toArray();
    expect(vehicle.reminderIntervals).toEqual({ 'local-brakes': { km: 12000 } });
  });

  test('creates a local identity when a server ReminderType is first observed', async () => {
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'new-remote-type',
          data: () => ({
            name: 'New type',
            userId: 'user123',
            defaultIntervalDays: 180,
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('new-remote-type')).toEqual(
        expect.objectContaining({
          id: 'new-remote-type',
          name: 'New type',
          defaultIntervalDays: 180,
        }),
      );
    });

    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user123', 'reminderType', 'new-remote-type'])
      .first()).toEqual(expect.objectContaining({
        localId: 'new-remote-type',
        remoteId: 'new-remote-type',
      }));
  });

  test('logs subscription setup failures without throwing to the caller', async () => {
    const error = new Error('snapshot subscription failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockOnSnapshot.mockImplementation(() => {
      throw error;
    });

    expect(() => provider.subscribeRemoteSnapshots()).not.toThrow();

    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith(
        'Unable to subscribe to ReminderType cloud snapshots:',
        error,
      );
    });
    consoleError.mockRestore();
  });

  test('maps remote Vehicle IDs and preserves an existing local reminder interval', async () => {
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'vehicle',
      localId: 'local-vehicle',
      remoteId: 'remote-vehicle',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await vehiclesTable.add({
      userId: 'user123',
      nickname: 'Mapped vehicle',
      createdAt: new Date(),
      updatedAt: new Date(),
      reminderIntervals: {
        'remote-brakes': { km: 12000 },
        'local-brakes': { km: 15000 },
      },
    });

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({
            name: 'Brake Pads',
            userId: 'user123',
            vehicleId: 'remote-vehicle',
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('local-brakes')).toEqual(
        expect.objectContaining({
          id: 'local-brakes',
          vehicleId: 'local-vehicle',
        }),
      );
    });

    const [vehicle] = await vehiclesTable.where('userId').equals('user123').toArray();
    expect(vehicle.reminderIntervals).toEqual({
      'local-brakes': { km: 15000 },
    });
  });

  test('does not overwrite a local ReminderType with unresolved outbox intent', async () => {
    await reminderTypesTable.add({
      id: 'local-brakes',
      userId: 'user123',
      name: 'Local pending edit',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await syncOutboxTable.add({
      operationId: 'pending-update',
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      operationType: 'update',
      payload: { name: 'Local pending edit' },
      dependsOnOperationIds: [],
      createdAt: new Date(),
      status: 'pending',
      attemptCount: 0,
    } as never);

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({
            name: 'Stale cloud value',
            userId: 'user123',
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(async () => {
      expect(await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals(['user123', 'reminderType', 'remote-brakes'])
        .first()).toBeDefined();
    });

    expect(await reminderTypesTable.get('local-brakes')).toEqual(
      expect.objectContaining({ name: 'Local pending edit' }),
    );
  });

  test('allows an acknowledged outbox operation to converge from an authoritative snapshot', async () => {
    await reminderTypesTable.add({
      id: 'local-brakes',
      userId: 'user123',
      name: 'Previously synced name',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await syncOutboxTable.add({
      operationId: 'acknowledged-update',
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      operationType: 'update',
      payload: { name: 'Server value' },
      dependsOnOperationIds: [],
      createdAt: new Date(),
      status: 'acknowledged',
      attemptCount: 1,
    } as never);

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({ name: 'Authoritative server value', userId: 'user123' }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('local-brakes')).toEqual(
        expect.objectContaining({ name: 'Authoritative server value' }),
      );
    });
  });

  test('allows a superseded outbox operation to converge from an authoritative snapshot', async () => {
    await reminderTypesTable.add({
      id: 'local-brakes',
      userId: 'user123',
      name: 'Stale local value',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await syncOutboxTable.add({
      operationId: 'superseded-update',
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      operationType: 'update',
      payload: { name: 'Obsolete local value' },
      dependsOnOperationIds: [],
      createdAt: new Date(),
      status: 'superseded',
      attemptCount: 1,
      supersededByOperationId: 'replacement-update',
      resolution: 'rebase',
      resolvedAt: new Date(),
    } as never);

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({ name: 'Authoritative server value', userId: 'user123' }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('local-brakes')).toEqual(
        expect.objectContaining({ name: 'Authoritative server value' }),
      );
    });
  });

  test('keeps a blocked outbox operation protected from cloud snapshot replacement', async () => {
    await reminderTypesTable.add({
      id: 'local-brakes',
      userId: 'user123',
      name: 'Blocked local value',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await syncOutboxTable.add({
      operationId: 'blocked-update',
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      operationType: 'update',
      payload: { name: 'Blocked local value' },
      dependsOnOperationIds: [],
      createdAt: new Date(),
      status: 'blocked',
      attemptCount: 1,
      blockedReason: 'conflict',
    } as never);

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({ name: 'Stale cloud value', userId: 'user123' }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals(['user123', 'reminderType', 'remote-brakes'])
        .first()).toBeDefined();
    });

    expect(await reminderTypesTable.get('local-brakes')).toEqual(
      expect.objectContaining({ name: 'Blocked local value' }),
    );
  });

  test('logs snapshot decoding failures without materializing partial records', async () => {
    const error = new Error('snapshot data could not be decoded');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'invalid-type',
          data: () => {
            throw error;
          },
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith(
        'Unable to persist ReminderType cloud snapshot:',
        error,
      );
    });

    // Decoding fails before the persistence transaction starts, so no local
    // identity or ReminderType row should be created.
    expect(await syncIdentityMapTable.toArray()).toHaveLength(0);
    expect(await reminderTypesTable.toArray()).toHaveLength(0);
    consoleError.mockRestore();
  });

  test('reconciles a child Vehicle reference when its parent identity arrives later', async () => {
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false, hasPendingWrites: false },
        docs: [{
          id: 'remote-type-before-parent',
          data: () => ({
            name: 'Child arrives first',
            userId: 'user123',
            vehicleId: 'remote-vehicle-arrives-later',
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('remote-type-before-parent')).toEqual(
        expect.objectContaining({
          userId: 'user123',
          vehicleId: 'remote-vehicle-arrives-later',
        }),
      );
    });

    const result = await materializeVehicleSnapshot('user123', [{
      id: 'remote-vehicle-arrives-later',
      data: {
        userId: 'user123',
        nickname: 'Parent arrives later',
        revision: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    }]);

    expect(result.inserted).toBe(1);
    const vehicleIdentity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user123', 'vehicle', 'remote-vehicle-arrives-later'])
      .first();
    expect(vehicleIdentity).toBeDefined();

    expect(await reminderTypesTable.get('remote-type-before-parent')).toEqual(
      expect.objectContaining({
        vehicleId: vehicleIdentity?.localId,
      }),
    );
  });

  test('preserves an unmapped remote vehicle ID and ignores unrelated intervals', async () => {
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-type',
      remoteId: 'remote-type',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await vehiclesTable.add({
      userId: 'user123',
      nickname: 'Unmapped vehicle',
      createdAt: new Date(),
      updatedAt: new Date(),
      reminderIntervals: { 'another-type': { km: 9000 } },
    });

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-type',
          data: () => ({
            name: 'Remote type',
            icon: 42,
            vehicleId: 'remote-vehicle-without-local-identity',
            defaultIntervalKm: '12000',
            defaultIntervalDays: null,
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('local-type')).toEqual(
        expect.objectContaining({
          id: 'local-type',
          name: 'Remote type',
          icon: undefined,
          vehicleId: 'remote-vehicle-without-local-identity',
          defaultIntervalKm: undefined,
          defaultIntervalDays: undefined,
        }),
      );
    });

    const [vehicle] = await vehiclesTable.where('userId').equals('user123').toArray();
    expect(vehicle.reminderIntervals).toEqual({ 'another-type': { km: 9000 } });
  });


  test('stops a snapshot listener when unsubscribed before setup completes', async () => {
    const stop = vi.fn();
    mockOnSnapshot.mockReturnValue(stop);

    const unsubscribe = provider.subscribeRemoteSnapshots();
    unsubscribe();

    await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    expect(stop).toHaveBeenCalledOnce();
  });

  test('handles snapshots without a Vehicle mapping or matching interval keys', async () => {
    await vehiclesTable.add({
      userId: 'user123',
      nickname: 'Vehicle without intervals',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await vehiclesTable.add({
      userId: 'user123',
      nickname: 'Vehicle with unrelated intervals',
      createdAt: new Date(),
      updatedAt: new Date(),
      reminderIntervals: { 'another-type': { km: 9000 } },
    });

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-type-without-vehicle',
          data: () => ({
            name: 'General reminder',
            userId: 'user123',
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('remote-type-without-vehicle')).toEqual(
        expect.objectContaining({
          id: 'remote-type-without-vehicle',
          name: 'General reminder',
          vehicleId: undefined,
        }),
      );
    });

    const vehicles = await vehiclesTable.where('userId').equals('user123').toArray();
    expect(vehicles).toHaveLength(2);
    expect(vehicles[1].reminderIntervals).toEqual({ 'another-type': { km: 9000 } });
  });


  test('normalizes vehicle interval keys without overwriting a type with pending intent', async () => {
    await reminderTypesTable.add({
      id: 'local-brakes',
      userId: 'user123',
      name: 'Local pending edit',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await vehiclesTable.add({
      userId: 'user123',
      nickname: 'Vehicle with remote interval key',
      createdAt: new Date(),
      updatedAt: new Date(),
      reminderIntervals: { 'remote-brakes': { km: 12000 } },
    });
    await syncOutboxTable.add({
      operationId: 'pending-update-with-interval',
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-brakes',
      remoteId: 'remote-brakes',
      operationType: 'update',
      payload: { name: 'Local pending edit' },
      dependsOnOperationIds: [],
      createdAt: new Date(),
      status: 'inFlight',
      attemptCount: 1,
    } as never);

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [{
          id: 'remote-brakes',
          data: () => ({ name: 'Stale cloud value', userId: 'user123' }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      const [vehicle] = await vehiclesTable.where('userId').equals('user123').toArray();
      expect(vehicle.reminderIntervals).toEqual({ 'local-brakes': { km: 12000 } });
    });

    expect(await reminderTypesTable.get('local-brakes')).toEqual(
      expect.objectContaining({ name: 'Local pending edit' }),
    );
  });

  test('persists valid documents when another document in the same snapshot cannot be decoded', async () => {
    const error = new Error('one snapshot document is malformed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false },
        docs: [
          {
            id: 'invalid-type',
            data: () => {
              throw error;
            },
          },
          {
            id: 'valid-type',
            data: () => ({
              name: 'Valid reminder type',
              userId: 'user123',
            }),
          },
        ],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('valid-type')).toEqual(
        expect.objectContaining({
          id: 'valid-type',
          name: 'Valid reminder type',
        }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        'Unable to persist ReminderType cloud snapshot:',
        error,
      );
    });

    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user123', 'reminderType', 'invalid-type'])
      .first()).toBeUndefined();
    consoleError.mockRestore();
  });

  test('removes a remotely deleted custom type from a complete server snapshot but keeps its identity', async () => {
    await reminderTypesTable.add({
      id: 'local-deleted-type',
      userId: 'user123',
      name: 'Deleted on another device',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-deleted-type',
      remoteId: 'remote-deleted-type',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({ metadata: { fromCache: false, hasPendingWrites: false }, docs: [] });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();

    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('local-deleted-type')).toBeUndefined();
    });
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user123', 'reminderType', 'remote-deleted-type'])
      .first()).toEqual(expect.objectContaining({ localId: 'local-deleted-type' }));
  });

  test.each(['pending', 'inFlight', 'blocked'] as const)(
    'preserves a remotely missing type while a %s operation is unresolved',
    async (status) => {
      await reminderTypesTable.add({
        id: 'local-protected-type',
        userId: 'user123',
        name: 'Local intent',
        isCustom: true,
      });
      await syncIdentityMapTable.add({
        userId: 'user123',
        entityType: 'reminderType',
        localId: 'local-protected-type',
        remoteId: 'remote-protected-type',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await syncOutboxTable.add({
        operationId: `unresolved-${status}`,
        userId: 'user123',
        entityType: 'reminderType',
        localId: 'local-protected-type',
        remoteId: 'remote-protected-type',
        operationType: 'update',
        payload: { name: 'Local intent' },
        dependsOnOperationIds: [],
        createdAt: new Date(),
        status,
        attemptCount: status === 'pending' ? 0 : 1,
      } as never);

      mockOnSnapshot.mockImplementation((_query, _options, callback) => {
        callback({ metadata: { fromCache: false, hasPendingWrites: false }, docs: [] });
        return vi.fn();
      });

      provider.subscribeRemoteSnapshots();
      await vi.waitFor(async () => {
        expect(await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals(['user123', 'reminderType', 'remote-protected-type'])
          .first()).toBeDefined();
      });

      expect(await reminderTypesTable.get('local-protected-type')).toEqual(
        expect.objectContaining({ name: 'Local intent' }),
      );
    },
  );

  test('does not infer remote deletion from a snapshot with pending Firestore writes', async () => {
    await reminderTypesTable.add({
      id: 'local-pending-write-type',
      userId: 'user123',
      name: 'Keep until server-confirmed',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-pending-write-type',
      remoteId: 'remote-pending-write-type',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({ metadata: { fromCache: false, hasPendingWrites: true }, docs: [] });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    await Promise.resolve();

    expect(await reminderTypesTable.get('local-pending-write-type')).toBeDefined();
  });

  test('fails closed on a malformed document instead of treating its absence as deletion', async () => {
    await reminderTypesTable.add({
      id: 'local-malformed-snapshot-type',
      userId: 'user123',
      name: 'Must remain until a valid complete snapshot',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-malformed-snapshot-type',
      remoteId: 'remote-malformed-snapshot-type',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const error = new Error('malformed document');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false, hasPendingWrites: false },
        docs: [{ id: 'invalid', data: () => { throw error; } }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(
      'Unable to persist ReminderType cloud snapshot:',
      error,
    ));

    expect(await reminderTypesTable.get('local-malformed-snapshot-type')).toBeDefined();
    consoleError.mockRestore();
  });

  test('reuses the retained local identity if a remotely deleted type reappears', async () => {
    await reminderTypesTable.add({
      id: 'stable-local-type',
      userId: 'user123',
      name: 'Old value',
      isCustom: true,
    });
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'stable-local-type',
      remoteId: 'stable-remote-type',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    let emitSnapshot: ((snapshot: {
      metadata: { fromCache: boolean; hasPendingWrites?: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
    }) => void) | undefined;
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      emitSnapshot = callback as typeof emitSnapshot;
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(emitSnapshot).toBeDefined());
    emitSnapshot!({ metadata: { fromCache: false, hasPendingWrites: false }, docs: [] });
    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('stable-local-type')).toBeUndefined();
    });
    emitSnapshot!({
      metadata: { fromCache: false, hasPendingWrites: false },
      docs: [{
        id: 'stable-remote-type',
        data: () => ({ name: 'Reappeared', userId: 'user123' }),
      }],
    });
    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('stable-local-type')).toEqual(
        expect.objectContaining({ name: 'Reappeared' }),
      );
    });
    expect(await reminderTypesTable.get('stable-remote-type')).toBeUndefined();
  });

  test('ignores a queued snapshot after the same UID starts a new auth session', async () => {
    let emitSnapshot: ((snapshot: {
      metadata: { fromCache: boolean; hasPendingWrites?: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
    }) => void) | undefined;
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      emitSnapshot = callback as typeof emitSnapshot;
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(emitSnapshot).toBeDefined());
    emitSnapshot!({
      metadata: { fromCache: false, hasPendingWrites: false },
      docs: [{ id: 'stale-same-uid-type', data: () => ({ name: 'Stale session' }) }],
    });

    // UID equality does not make a previous sign-in session authoritative.
    advanceAuthSessionGeneration();
    await (provider as unknown as { snapshotQueue: Promise<void> }).snapshotQueue;

    expect(await reminderTypesTable.get('stale-same-uid-type')).toBeUndefined();
    expect(await syncIdentityMapTable.toArray()).toHaveLength(0);
  });

  test('rejects an old account snapshot that arrives after the new account snapshot', async () => {
    let emitOldSnapshot: ((snapshot: {
      metadata: { fromCache: boolean; hasPendingWrites?: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
    }) => void) | undefined;
    let emitNewSnapshot: typeof emitOldSnapshot;
    mockOnSnapshot
      .mockImplementationOnce((_query, _options, callback) => {
        emitOldSnapshot = callback as typeof emitOldSnapshot;
        return vi.fn();
      })
      .mockImplementationOnce((_query, _options, callback) => {
        emitNewSnapshot = callback as typeof emitNewSnapshot;
        return vi.fn();
      });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(emitOldSnapshot).toBeDefined());

    advanceAuthSessionGeneration();
    const newProvider = new FirestoreReminderTypeSnapshotProvider('user456');
    newProvider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(emitNewSnapshot).toBeDefined());

    emitNewSnapshot!({
      metadata: { fromCache: false, hasPendingWrites: false },
      docs: [{ id: 'new-account-type', data: () => ({ name: 'Current account' }) }],
    });
    await vi.waitFor(async () => {
      expect(await reminderTypesTable.get('new-account-type')).toEqual(
        expect.objectContaining({ userId: 'user456', name: 'Current account' }),
      );
    });

    // The old listener delivers late, after the new session is already active.
    emitOldSnapshot!({
      metadata: { fromCache: false, hasPendingWrites: false },
      docs: [{ id: 'old-account-type', data: () => ({ name: 'Old account' }) }],
    });
    await (provider as unknown as { snapshotQueue: Promise<void> }).snapshotQueue;

    expect(await reminderTypesTable.get('old-account-type')).toBeUndefined();
    expect(await reminderTypesTable.get('new-account-type')).toEqual(
      expect.objectContaining({ userId: 'user456', name: 'Current account' }),
    );
  });

  test('aborts snapshot materialization when the auth session changes during its Dexie transaction', async () => {
    await syncIdentityMapTable.add({
      userId: 'user123',
      entityType: 'reminderType',
      localId: 'local-session-fenced-type',
      remoteId: 'remote-session-fenced-type',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      callback({
        metadata: { fromCache: false, hasPendingWrites: false },
        docs: [{
          id: 'remote-session-fenced-type',
          // Trigger the auth transition while materialization is inside the
          // transaction, after its identity lookup and before the row write.
          data: () => ({
            get name() {
              advanceAuthSessionGeneration();
              return 'Must not commit after session change';
            },
          }),
        }],
      });
      return vi.fn();
    });

    provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    await (provider as unknown as { snapshotQueue: Promise<void> }).snapshotQueue;

    expect(await reminderTypesTable.get('local-session-fenced-type')).toBeUndefined();
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user123', 'reminderType', 'remote-session-fenced-type'])
      .first()).toEqual(expect.objectContaining({ localId: 'local-session-fenced-type' }));
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test('prevents queued snapshot work after the listener is unsubscribed', async () => {
    let emitSnapshot: ((snapshot: {
      metadata: { fromCache: boolean; hasPendingWrites?: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
    }) => void) | undefined;
    mockOnSnapshot.mockImplementation((_query, _options, callback) => {
      emitSnapshot = callback as typeof emitSnapshot;
      return vi.fn();
    });

    const unsubscribe = provider.subscribeRemoteSnapshots();
    await vi.waitFor(() => expect(emitSnapshot).toBeDefined());
    emitSnapshot!({
      metadata: { fromCache: false, hasPendingWrites: false },
      docs: [{ id: 'unsubscribed-type', data: () => ({ name: 'Must not materialize' }) }],
    });
    unsubscribe();
    await (provider as unknown as { snapshotQueue: Promise<void> }).snapshotQueue;

    expect(await reminderTypesTable.get('unsubscribed-type')).toBeUndefined();
  });



});
