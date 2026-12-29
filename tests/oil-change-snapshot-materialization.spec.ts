import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('legacy Oil Change snapshots preserve numeric Dexie IDs and tombstones', async ({ page }) => {
  const uniqueId = Date.now().toString();
  const email = `legacy-oil-snapshot-${uniqueId}@example.com`;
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
      { deliverOilChangeMutation },
      { subscribeOilChangeSnapshots },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/oilChangeOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/oilChangeSnapshotSync.ts'),
    ]);
    const database = localDbModule.default;
    await database.open();
    const vehicleRemoteId = `oil-snapshot-vehicle-${uniqueId}`;
    const oilRemoteId = `legacy_${uid}_oilChange_snapshot_${uniqueId}`;
    const createdAt = new Date('2026-12-28T10:00:00.000Z');

    await deliverVehicleMutation(db, {
      operationId: `oil-snapshot-vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleRemoteId,
      operationType: 'create',
      payload: {
        userId: uid, nickname: 'Oil snapshot parent', revision: 1,
        lifecycle: 'active', createdAt, updatedAt: createdAt,
      },
    });
    const localVehicleId = await localDbModule.vehiclesTable.add({
      userId: uid, nickname: 'Oil snapshot parent', createdAt, updatedAt: createdAt,
    });
    await localDbModule.syncIdentityMapTable.add({
      userId: uid, entityType: 'vehicle', localId: String(localVehicleId),
      remoteId: vehicleRemoteId, createdAt, updatedAt: createdAt,
    });

    const create = {
      operationId: `oil-snapshot-create-${uniqueId}`,
      userId: uid,
      entityType: 'oilChange' as const,
      remoteId: oilRemoteId,
      operationType: 'create' as const,
      createdAt,
      baseRevision: 0,
      payload: {
        userId: uid, vehicleId: vehicleRemoteId,
        date: new Date('2026-12-27T00:00:00.000Z'),
        odometer: 70000, notes: 'Legacy snapshot',
        createdAt,
      },
    };
    await deliverOilChangeMutation(db, create);
    const stop = subscribeOilChangeSnapshots(uid);
    const waitFor = async (predicate: () => Promise<boolean>) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        if (await predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };

    const materialized = await waitFor(async () => {
      const rows = await localDbModule.oilChangesTable.where('userId').equals(uid).toArray();
      return rows.some((row) => row.vehicleId === localVehicleId && row.odometer === 70000);
    });
    const initialRows = await localDbModule.oilChangesTable.where('userId').equals(uid).toArray();
    const localId = initialRows.find((row) => row.odometer === 70000)?.id;

    await deliverOilChangeMutation(db, {
      ...create,
      operationId: `oil-snapshot-update-${uniqueId}`,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, odometer: 71000 },
    });
    const updated = await waitFor(async () =>
      (await localDbModule.oilChangesTable.get(localId))?.odometer === 71000,
    );

    await deliverOilChangeMutation(db, {
      ...create,
      operationId: `oil-snapshot-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId: vehicleRemoteId },
    });
    const deleted = await waitFor(async () =>
      (await localDbModule.oilChangesTable.get(localId)) === undefined,
    );
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([uid, 'oilChange', oilRemoteId])
      .first();

    stop();
    database.close();
    return { materialized, localId, updated, deleted, identity };
  }, { uid: user.localId, uniqueId });

  expect(result.materialized).toBe(true);
  expect(typeof result.localId).toBe('number');
  expect(result.updated).toBe(true);
  expect(result.deleted).toBe(true);
  expect(result.identity?.remoteDeleted).toBe(true);
  expect(result.identity?.remoteRevision).toBe(3);
});
