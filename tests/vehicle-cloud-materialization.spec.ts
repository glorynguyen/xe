import { expect, test, type Page } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { readIndexedDB } from './utils/db';
import { ensureOnDashboard } from './fixtures';

const DB_NAME = 'OilReminderDB';

async function openAuthenticatedDashboard(page: Page, email: string, password: string) {
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');

  await page.addInitScript((uid: string) => {
    window.localStorage.setItem('installPromptDismissed', 'permanent');
    window.localStorage.setItem(`migration_completed_${uid}`, 'true');
  }, user.localId);
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);
  return user;
}

test('Firestore Vehicle snapshots materialize once, update by revision, and survive reload', async ({ page, context }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-materialize-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await openAuthenticatedDashboard(page, email, password);
  const remoteId = `materialized-vehicle-${uniqueId}`;

  await page.evaluate(async ({ uid, remoteId }) => {
    const [{ db }, { deliverVehicleMutation }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
    ]);
    const now = new Date();
    await deliverVehicleMutation(db, {
      operationId: `materialize-create-${remoteId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Cloud Vehicle v1',
        model: 'Honda Civic',
        year: 2024,
        revision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      },
    });
  }, { uid: user.localId, remoteId });

  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      userId?: string; nickname: string; syncRevision?: number;
    }>;
    const identities = await readIndexedDB(page, DB_NAME, 'syncIdentityMap') as Array<{
      userId: string; entityType: string; localId: string; remoteId: string;
    }>;
    const vehicle = vehicles.find((row) => row.userId === user.localId && row.nickname === 'Cloud Vehicle v1');
    const mappings = identities.filter((row) =>
      row.userId === user.localId && row.entityType === 'vehicle' && row.remoteId === remoteId,
    );
    return { revision: vehicle?.syncRevision, mappingCount: mappings.length, localId: mappings[0]?.localId };
  }).toEqual({ revision: 1, mappingCount: 1, localId: expect.any(String) });

  await page.evaluate(async ({ uid, remoteId }) => {
    const [{ db }, { deliverVehicleMutation }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
    ]);
    await deliverVehicleMutation(db, {
      operationId: `materialize-update-${remoteId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId,
      operationType: 'update',
      baseRevision: 1,
      payload: {
        userId: uid,
        nickname: 'Cloud Vehicle v2',
        updatedAt: new Date(),
      },
    });
  }, { uid: user.localId, remoteId });

  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      userId?: string; nickname: string; syncRevision?: number;
    }>;
    const row = vehicles.find((vehicle) => vehicle.userId === user.localId && vehicle.nickname.startsWith('Cloud Vehicle'));
    return row ? { nickname: row.nickname, revision: row.syncRevision } : null;
  }).toEqual({ nickname: 'Cloud Vehicle v2', revision: 2 });

  const staleResult = await page.evaluate(async ({ uid, remoteId }) => {
    const { materializeVehicleSnapshot } = await import(/* @vite-ignore */ '/src/services/vehicleSnapshotReconciliation.ts');
    return materializeVehicleSnapshot(uid, [{
      id: remoteId,
      data: {
        userId: uid,
        nickname: 'Stale Cloud Vehicle v1',
        revision: 1,
        lifecycle: 'active',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    }]);
  }, { uid: user.localId, remoteId });
  expect(staleResult.skippedStale).toBe(1);

  await page.reload();
  await ensureOnDashboard(page);
  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      userId?: string; nickname: string; syncRevision?: number;
    }>;
    return vehicles.filter((vehicle) =>
      vehicle.userId === user.localId && vehicle.nickname === 'Cloud Vehicle v2' && vehicle.syncRevision === 2,
    ).length;
  }).toBe(1);

  const identities = await readIndexedDB(page, DB_NAME, 'syncIdentityMap') as Array<{
    userId: string; entityType: string; remoteId: string;
  }>;
  expect(identities.filter((row) =>
    row.userId === user.localId && row.entityType === 'vehicle' && row.remoteId === remoteId,
  )).toHaveLength(1);

  const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{ remoteId: string }>;
  expect(outbox.some((entry) => entry.remoteId === remoteId)).toBe(false);
});

test('remote snapshots never overwrite an account Vehicle with pending local outbox intent', async ({ page, context }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-pending-preserve-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await openAuthenticatedDashboard(page, email, password);

  const localVehicle = await page.evaluate(async ({ uid }) => {
    const [localDbModule, firebaseModule, providerModule, adapterModule] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
    ]);
    const { syncOutboxTable } = localDbModule;
    const { db } = firebaseModule;
    const { IndexedDBVehicleProvider } = providerModule;
    const { deliverVehicleMutation } = adapterModule;
    const provider = new IndexedDBVehicleProvider(uid);
    const localId = await provider.addVehicle({ nickname: 'Local pending intent' });
    const operation = await syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between([uid, 'vehicle', localId, 0], [uid, 'vehicle', localId, Number.MAX_SAFE_INTEGER])
      .first();
    if (!operation || operation.operationType !== 'create' || !operation.payload) {
      throw new Error('Expected a durable local Vehicle create operation');
    }

    await deliverVehicleMutation(db, {
      operationId: operation.operationId,
      userId: uid,
      entityType: 'vehicle',
      remoteId: operation.remoteId,
      operationType: 'create',
      payload: operation.payload,
    });
    await deliverVehicleMutation(db, {
      operationId: `remote-update-${operation.operationId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: operation.remoteId,
      operationType: 'update',
      baseRevision: 1,
      payload: {
        userId: uid,
        nickname: 'Remote changed while local pending',
        updatedAt: new Date(),
      },
    });

    return { localId, remoteId: operation.remoteId, operationId: operation.operationId };
  }, { uid: user.localId });

  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      id: number; userId?: string; nickname: string; syncRevision?: number;
    }>;
    const row = vehicles.find((vehicle) => vehicle.id === Number(localVehicle.localId));
    return row ? { nickname: row.nickname, revision: row.syncRevision } : null;
  }).toEqual({ nickname: 'Local pending intent', revision: 0 });

  const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
    operationId: string; status: string; remoteId: string;
  }>;
  expect(outbox).toEqual(expect.arrayContaining([
    expect.objectContaining({
      operationId: localVehicle.operationId,
      status: 'pending',
      remoteId: localVehicle.remoteId,
    }),
  ]));
});

test('unmapped legacy account Vehicles block cloud inserts rather than creating duplicates', async ({ page, context }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-unmapped-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await openAuthenticatedDashboard(page, email, password);
  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [{ vehiclesTable }, { materializeVehicleSnapshot }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleSnapshotReconciliation.ts'),
    ]);
    await vehiclesTable.add({
      userId: uid,
      nickname: 'Legacy unmapped Vehicle',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return materializeVehicleSnapshot(uid, [{
      id: `unmapped-cloud-${uniqueId}`,
      data: {
        userId: uid,
        nickname: 'Cloud Vehicle must not duplicate legacy',
        revision: 1,
        lifecycle: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    }]);
  }, { uid: user.localId, uniqueId });

  expect(result.skippedUnmapped).toBe(1);
  const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{ userId?: string; nickname: string }>;
  expect(vehicles.filter((vehicle) => vehicle.userId === user.localId)).toEqual([
    expect.objectContaining({ nickname: 'Legacy unmapped Vehicle' }),
  ]);
});

test('remote deletion tombstones hide mapped Vehicles from the offline cache without enqueuing a second delete', async ({ page, context }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-tombstone-cache-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await openAuthenticatedDashboard(page, email, password);
  const remoteId = `tombstone-cache-${uniqueId}`;

  await page.evaluate(async ({ uid, remoteId }) => {
    const [{ db }, { deliverVehicleMutation }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
    ]);
    const now = new Date();
    await deliverVehicleMutation(db, {
      operationId: `tombstone-create-${remoteId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Vehicle to tombstone',
        revision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      },
    });
  }, { uid: user.localId, remoteId });

  await expect.poll(async () => {
    const identities = await readIndexedDB(page, DB_NAME, 'syncIdentityMap') as Array<{
      userId: string; entityType: string; remoteId: string;
    }>;
    return identities.filter((row) =>
      row.userId === user.localId && row.entityType === 'vehicle' && row.remoteId === remoteId,
    ).length;
  }).toBe(1);

  const result = await page.evaluate(async ({ uid, remoteId }) => {
    const { materializeVehicleSnapshot } = await import(/* @vite-ignore */ '/src/services/vehicleSnapshotReconciliation.ts');
    return materializeVehicleSnapshot(uid, [{
      id: remoteId,
      data: {
        userId: uid,
        nickname: 'Vehicle to tombstone',
        revision: 2,
        lifecycle: 'deleting',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    }]);
  }, { uid: user.localId, remoteId });
  expect(result.ignoredDeleting).toBe(1);

  const staleActiveResult = await page.evaluate(async ({ uid, remoteId }) => {
    const { materializeVehicleSnapshot } = await import(/* @vite-ignore */ '/src/services/vehicleSnapshotReconciliation.ts');
    return materializeVehicleSnapshot(uid, [{
      id: remoteId,
      data: {
        userId: uid,
        nickname: 'Stale active Vehicle',
        revision: 1,
        lifecycle: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    }]);
  }, { uid: user.localId, remoteId });
  expect(staleActiveResult.skippedStale).toBe(1);

  const visibility = await page.evaluate(async ({ uid }) => {
    const { IndexedDBVehicleProvider } = await import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts');
    const provider = new IndexedDBVehicleProvider(uid);
    return new Promise<{ visibleCount: number; visibleNames: string[] }>((resolve) => {
      let unsubscribe = () => {};
      unsubscribe = provider.getVehicles((vehicles) => {
        unsubscribe();
        resolve({
          visibleCount: vehicles.length,
          visibleNames: vehicles.map((vehicle) => vehicle.nickname),
        });
      });
    });
  }, { uid: user.localId });

  expect(visibility.visibleNames).not.toContain('Vehicle to tombstone');
  const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
    userId?: string; nickname: string; lifecycle?: string; syncRevision?: number;
  }>;
  expect(vehicles).toEqual(expect.arrayContaining([
    expect.objectContaining({
      userId: user.localId,
      nickname: 'Vehicle to tombstone',
      lifecycle: 'deleting',
      syncRevision: 2,
    }),
  ]));
  const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{ remoteId: string }>;
  expect(outbox.some((entry) => entry.remoteId === remoteId)).toBe(false);
});
