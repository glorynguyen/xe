import { expect, test } from '@playwright/test';

test('atomically journals Fuel Record create/delete and orders Vehicle cascade dependencies', async ({ page }) => {
  await page.route('**/*', async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head></head><body></body></html>',
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const localDbModule = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const vehicleModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'
    );
    const fuelModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBFuelRecordProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'fuel-outbox-atomicity-account';
    const vehicles = new vehicleModule.IndexedDBVehicleProvider(userId);
    const fuel = new fuelModule.IndexedDBFuelRecordProvider(userId);
    const outbox = localDbModule.syncOutboxTable;
    const vehicleId = await vehicles.addVehicle({ nickname: 'Fuel parent' });
    const vehicleCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .first();
    const vehicleIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'vehicle', vehicleId])
      .first();

    await fuel.addFuelRecord({
      vehicleId,
      date: new Date('2026-12-26T00:00:00.000Z'),
      odometer: 52000,
      liters: 38.5,
      totalCost: 75,
      fullTank: true,
      notes: 'Fuel test',
    });
    const localFuel = (await localDbModule.fuelRecordsTable
      .where('userId').equals(userId).toArray())[0];
    const fuelIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'fuelRecord', localFuel.id])
      .first();
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'fuelRecord', localFuel.id, 0],
        [userId, 'fuelRecord', localFuel.id, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await fuel.deleteFuelRecord(localFuel.id);
    const deleteOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'fuelRecord', localFuel.id, 0],
        [userId, 'fuelRecord', localFuel.id, Number.MAX_SAFE_INTEGER],
      )
      .last();
    const deletedFuel = await localDbModule.fuelRecordsTable.get(localFuel.id);

    await vehicles.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    const rollbackVehicleId = await vehicles.addVehicle({ nickname: 'Fuel rollback parent' });
    const beforeIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'fuelRecord').length;
    const beforeOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'fuelRecord').length;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry) => {
      await originalAdd(entry);
      throw new Error('injected Fuel Record outbox failure');
    };
    let rollbackError = '';
    try {
      await fuel.addFuelRecord({
        vehicleId: rollbackVehicleId,
        date: new Date('2026-12-27T00:00:00.000Z'),
        odometer: 53000,
        liters: 30,
        fullTank: false,
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const rollbackRows = await localDbModule.fuelRecordsTable
      .where('userId').equals(userId).toArray();
    const afterIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'fuelRecord').length;
    const afterOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'fuelRecord').length;
    database.close();

    return {
      vehicleCreate, vehicleIdentity, fuelIdentity, createOperation,
      deleteOperation, deletedFuel, vehicleDelete, rollbackError,
      rollbackRows, beforeIdentityCount, afterIdentityCount,
      beforeOperationCount, afterOperationCount,
    };
  });

  expect(result.fuelIdentity).toEqual(expect.objectContaining({
    userId: 'fuel-outbox-atomicity-account',
    entityType: 'fuelRecord',
    localId: expect.any(String),
    remoteId: result.fuelIdentity?.localId,
  }));
  expect(result.createOperation).toEqual(expect.objectContaining({
    operationType: 'create',
    payload: expect.objectContaining({
      userId: 'fuel-outbox-atomicity-account',
      vehicleId: result.vehicleIdentity?.remoteId,
      odometer: 52000,
      liters: 38.5,
    }),
    dependsOnOperationIds: [result.vehicleCreate?.operationId],
  }));
  expect(result.deleteOperation).toEqual(expect.objectContaining({
    operationType: 'delete',
    remoteId: result.fuelIdentity?.remoteId,
    payload: { vehicleId: result.vehicleIdentity?.remoteId },
    dependsOnOperationIds: expect.arrayContaining([result.createOperation?.operationId]),
  }));
  expect(result.deletedFuel).toBeUndefined();
  expect(result.vehicleDelete?.dependsOnOperationIds).toEqual(expect.arrayContaining([
    result.createOperation?.operationId,
    result.deleteOperation?.operationId,
  ]));
  expect(result.rollbackError).toContain('injected Fuel Record outbox failure');
  expect(result.rollbackRows).toHaveLength(0);
  expect(result.afterIdentityCount).toBe(result.beforeIdentityCount);
  expect(result.afterOperationCount).toBe(result.beforeOperationCount);
});
