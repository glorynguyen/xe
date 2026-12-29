import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Fuel Record snapshot listener materializes cloud rows and applies tombstones', async ({ page }) => {
  const uniqueId = Date.now().toString();
  const email = `fuel-snapshot-${uniqueId}@example.com`;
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
      { deliverFuelRecordMutation },
      { subscribeFuelRecordSnapshots },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/fuelRecordOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/fuelRecordSnapshotSync.ts'),
    ]);
    const database = localDbModule.default;
    await database.open();

    const vehicleRemoteId = `fuel-snapshot-vehicle-${uniqueId}`;
    const fuelRemoteId = `fuel-snapshot-record-${uniqueId}`;
    const createdAt = new Date('2026-12-28T10:00:00.000Z');
    await deliverVehicleMutation(db, {
      operationId: `fuel-snapshot-vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleRemoteId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Fuel snapshot parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const localVehicleId = await localDbModule.vehiclesTable.add({
      userId: uid,
      nickname: 'Fuel snapshot parent',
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
      operationId: `fuel-snapshot-create-${uniqueId}`,
      userId: uid,
      entityType: 'fuelRecord' as const,
      remoteId: fuelRemoteId,
      operationType: 'create' as const,
      createdAt,
      payload: {
        userId: uid,
        vehicleId: vehicleRemoteId,
        date: new Date('2026-12-27T00:00:00.000Z'),
        odometer: 62000,
        liters: 42,
        totalCost: 90,
        fullTank: true,
        createdAt,
      },
    };
    await deliverFuelRecordMutation(db, create);

    const stop = subscribeFuelRecordSnapshots(uid);
    const waitFor = async (predicate: () => Promise<boolean>) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        if (await predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };
    const materialized = await waitFor(async () => {
      const row = await localDbModule.fuelRecordsTable.get(fuelRemoteId);
      return Boolean(row && row.vehicleId === String(localVehicleId));
    });
    const localBeforeDelete = await localDbModule.fuelRecordsTable.get(fuelRemoteId);

    await deliverFuelRecordMutation(db, {
      ...create,
      operationId: `fuel-snapshot-delete-${uniqueId}`,
      operationType: 'delete' as const,
      payload: { vehicleId: vehicleRemoteId },
    });
    const removed = await waitFor(async () =>
      (await localDbModule.fuelRecordsTable.get(fuelRemoteId)) === undefined,
    );
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([uid, 'fuelRecord', fuelRemoteId])
      .first();

    stop();
    database.close();
    return { materialized, localBeforeDelete, removed, identity };
  }, { uid: user.localId, uniqueId });

  expect(result.materialized).toBe(true);
  expect(result.localBeforeDelete).toEqual(expect.objectContaining({
    userId: user.localId,
    vehicleId: expect.any(String),
    odometer: 62000,
    liters: 42,
  }));
  expect(result.removed).toBe(true);
  expect(result.identity?.remoteDeleted).toBe(true);
  expect(result.identity?.remoteRevision).toBe(2);
});
