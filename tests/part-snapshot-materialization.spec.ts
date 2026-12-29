import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Parts snapshot listener materializes revisioned cloud inventory and tombstones', async ({ page }) => {
  const uniqueId = Date.now().toString();
  const email = `parts-snapshot-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      localDbModule,
      { deliverVehicleMutation },
      { deliverPartMutation },
      { subscribePartSnapshots },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/partOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/partSnapshotSync.ts'),
    ]);
    const database = localDbModule.default;
    await database.open();
    const vehicleRemoteId = `parts-snapshot-vehicle-${uniqueId}`;
    const partRemoteId = `parts-snapshot-item-${uniqueId}`;
    const createdAt = new Date('2026-12-28T10:00:00.000Z');

    await deliverVehicleMutation(db, {
      operationId: `parts-snapshot-vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleRemoteId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Parts snapshot parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });
    const localVehicleId = await localDbModule.vehiclesTable.add({
      userId: uid,
      nickname: 'Parts snapshot parent',
      createdAt,
      updatedAt: createdAt,
    });
    await localDbModule.syncIdentityMapTable.add({
      userId: uid,
      entityType: 'vehicle',
      localId: String(localVehicleId),
      remoteId: vehicleRemoteId,
      createdAt,
      updatedAt: createdAt,
    });

    const create = {
      operationId: `parts-snapshot-create-${uniqueId}`,
      userId: uid,
      entityType: 'part' as const,
      remoteId: partRemoteId,
      operationType: 'create' as const,
      createdAt,
      baseRevision: 0,
      payload: {
        userId: uid,
        vehicleId: vehicleRemoteId,
        name: 'Cabin filter',
        quantity: 4,
        createdAt,
        updatedAt: createdAt,
      },
    };
    await deliverPartMutation(db, create);
    const stop = subscribePartSnapshots(uid);
    const waitFor = async (predicate: () => Promise<boolean>) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        if (await predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };

    const materialized = await waitFor(async () => {
      const row = await localDbModule.partsTable.get(partRemoteId);
      return Boolean(row && row.vehicleId === String(localVehicleId) && row.quantity === 4);
    });
    const update = {
      ...create,
      operationId: `parts-snapshot-update-${uniqueId}`,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, quantity: 6, updatedAt: new Date('2026-12-29T10:00:00.000Z') },
    };
    await deliverPartMutation(db, update);
    const updated = await waitFor(async () =>
      (await localDbModule.partsTable.get(partRemoteId))?.quantity === 6,
    );

    await deliverPartMutation(db, {
      ...create,
      operationId: `parts-snapshot-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId: vehicleRemoteId },
    });
    const deleted = await waitFor(async () =>
      (await localDbModule.partsTable.get(partRemoteId)) === undefined,
    );
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([uid, 'part', partRemoteId])
      .first();

    stop();
    database.close();
    return { materialized, updated, deleted, identity };
  }, { uid: user.localId, uniqueId });

  expect(result.materialized).toBe(true);
  expect(result.updated).toBe(true);
  expect(result.deleted).toBe(true);
  expect(result.identity?.remoteDeleted).toBe(true);
  expect(result.identity?.remoteRevision).toBe(3);
});
