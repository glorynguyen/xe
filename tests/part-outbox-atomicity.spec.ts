import { expect, test } from '@playwright/test';

test('atomically journals Parts create, absolute quantity updates and delete before Vehicle cascade', async ({ page }) => {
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
    const partModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBPartProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'parts-outbox-atomicity-account';
    const vehicles = new vehicleModule.IndexedDBVehicleProvider(userId);
    const parts = new partModule.IndexedDBPartProvider(userId);
    const outbox = localDbModule.syncOutboxTable;
    const vehicleId = await vehicles.addVehicle({ nickname: 'Parts parent' });
    const vehicleCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'vehicle', vehicleId, 0], [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER])
      .first();
    const vehicleIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]').equals([userId, 'vehicle', vehicleId]).first();

    const partId = await parts.addPart({
      vehicleId,
      name: 'Air filter',
      quantity: 4,
      minQuantity: 1,
      cost: 20,
    });
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'part', partId, 0], [userId, 'part', partId, Number.MAX_SAFE_INTEGER])
      .first();
    const localCreated = await localDbModule.partsTable.get(partId);

    await parts.updatePart(partId, { name: 'Premium air filter' });
    const firstUpdate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'part', partId, 0], [userId, 'part', partId, Number.MAX_SAFE_INTEGER])
      .last();

    await parts.adjustPartQuantity(partId, 2);
    const secondUpdate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'part', partId, 0], [userId, 'part', partId, Number.MAX_SAFE_INTEGER])
      .last();
    const localUpdated = await localDbModule.partsTable.get(partId);

    await parts.deletePart(partId);
    const deleteOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'part', partId, 0], [userId, 'part', partId, Number.MAX_SAFE_INTEGER])
      .last();
    const deletedPart = await localDbModule.partsTable.get(partId);

    await vehicles.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'vehicle', vehicleId, 0], [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER])
      .last();

    const rollbackVehicleId = await vehicles.addVehicle({ nickname: 'Parts rollback parent' });
    const beforeIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId').equals(userId).toArray()).filter((entry) => entry.entityType === 'part').length;
    const beforeOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'part').length;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry) => {
      await originalAdd(entry);
      throw new Error('injected Parts outbox failure');
    };
    let rollbackError = '';
    try {
      await parts.addPart({
        vehicleId: rollbackVehicleId,
        name: 'Rollback part',
        quantity: 1,
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    const rollbackRows = await localDbModule.partsTable
      .where('userId').equals(userId).toArray();
    const afterIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId').equals(userId).toArray()).filter((entry) => entry.entityType === 'part').length;
    const afterOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((entry) => entry.entityType === 'part').length;
    database.close();

    return {
      vehicleCreate, vehicleIdentity, partId, createOperation, localCreated,
      firstUpdate, secondUpdate, localUpdated, deleteOperation, deletedPart,
      vehicleDelete, rollbackError, rollbackRows, beforeIdentityCount,
      afterIdentityCount, beforeOperationCount, afterOperationCount,
    };
  });

  expect(result.localCreated).toEqual(expect.objectContaining({
    id: result.partId,
    syncRevision: 1,
    quantity: 4,
  }));
  expect(result.createOperation).toEqual(expect.objectContaining({
    operationType: 'create',
    baseRevision: 0,
    dependsOnOperationIds: [result.vehicleCreate?.operationId],
  }));
  expect(result.firstUpdate).toEqual(expect.objectContaining({
    operationType: 'update',
    baseRevision: 1,
    payload: expect.objectContaining({ name: 'Premium air filter' }),
    dependsOnOperationIds: expect.arrayContaining([result.createOperation?.operationId]),
  }));
  expect(result.secondUpdate).toEqual(expect.objectContaining({
    operationType: 'update',
    baseRevision: 2,
    payload: expect.objectContaining({ quantity: 6 }),
    dependsOnOperationIds: expect.arrayContaining([result.firstUpdate?.operationId]),
  }));
  expect(result.localUpdated).toEqual(expect.objectContaining({
    quantity: 6,
    syncRevision: 3,
  }));
  expect(result.deleteOperation).toEqual(expect.objectContaining({
    operationType: 'delete',
    baseRevision: 3,
    dependsOnOperationIds: expect.arrayContaining([
      result.createOperation?.operationId,
      result.firstUpdate?.operationId,
      result.secondUpdate?.operationId,
    ]),
  }));
  expect(result.deletedPart).toBeUndefined();
  expect(result.vehicleDelete?.dependsOnOperationIds).toEqual(expect.arrayContaining([
    result.createOperation?.operationId,
    result.firstUpdate?.operationId,
    result.secondUpdate?.operationId,
    result.deleteOperation?.operationId,
  ]));
  expect(result.rollbackError).toContain('injected Parts outbox failure');
  expect(result.rollbackRows).toHaveLength(0);
  expect(result.afterIdentityCount).toBe(result.beforeIdentityCount);
  expect(result.afterOperationCount).toBe(result.beforeOperationCount);
});
