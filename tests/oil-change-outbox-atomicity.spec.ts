import { expect, test } from '@playwright/test';

test('atomically journals legacy Oil Change create/update/delete with numeric local IDs', async ({ page }) => {
  await page.route('**/*', async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200, contentType: 'text/html',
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
    const oilModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBOilChangeProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'legacy-oil-outbox-atomicity-account';
    const vehicles = new vehicleModule.IndexedDBVehicleProvider(userId);
    const oil = new oilModule.IndexedDBOilChangeProvider(userId);
    const outbox = localDbModule.syncOutboxTable;
    const vehicleId = await vehicles.addVehicle({ nickname: 'Legacy oil parent' });
    const vehicleCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'vehicle', vehicleId, 0], [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER])
      .first();
    const vehicleIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]').equals([userId, 'vehicle', vehicleId]).first();

    await oil.addOilChange({
      vehicleId,
      date: new Date('2026-12-26T00:00:00.000Z'),
      odometer: 65000,
      notes: 'Legacy oil record',
    });
    const localRows = await localDbModule.oilChangesTable.where('userId').equals(userId).toArray();
    const row = localRows[0];
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'oilChange', String(row.id), 0], [userId, 'oilChange', String(row.id), Number.MAX_SAFE_INTEGER])
      .first();
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]').equals([userId, 'oilChange', String(row.id)]).first();

    await oil.updateOilChange(String(row.id), { odometer: 66000, notes: 'Updated legacy record' });
    const updateOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'oilChange', String(row.id), 0], [userId, 'oilChange', String(row.id), Number.MAX_SAFE_INTEGER])
      .last();
    const updatedRow = await localDbModule.oilChangesTable.get(row.id);

    await oil.deleteOilChange(String(row.id));
    const deleteOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'oilChange', String(row.id), 0], [userId, 'oilChange', String(row.id), Number.MAX_SAFE_INTEGER])
      .last();
    const deletedRow = await localDbModule.oilChangesTable.get(row.id);

    await vehicles.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'vehicle', vehicleId, 0], [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER])
      .last();

    const rollbackVehicleId = await vehicles.addVehicle({ nickname: 'Legacy oil rollback parent' });
    const beforeIdentityCount = (await localDbModule.syncIdentityMapTable.where('userId').equals(userId).toArray())
      .filter((item) => item.entityType === 'oilChange').length;
    const beforeOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((item) => item.entityType === 'oilChange').length;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry) => {
      await originalAdd(entry);
      throw new Error('injected legacy Oil Change outbox failure');
    };
    let rollbackError = '';
    try {
      await oil.addOilChange({
        vehicleId: rollbackVehicleId,
        date: new Date('2026-12-27T00:00:00.000Z'),
        odometer: 67000,
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }
    const rollbackRows = await localDbModule.oilChangesTable.where('userId').equals(userId).toArray();
    const afterIdentityCount = (await localDbModule.syncIdentityMapTable.where('userId').equals(userId).toArray())
      .filter((item) => item.entityType === 'oilChange').length;
    const afterOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((item) => item.entityType === 'oilChange').length;
    database.close();

    return {
      vehicleCreate, vehicleIdentity, row, identity, createOperation,
      updateOperation, updatedRow, deleteOperation, deletedRow, vehicleDelete,
      rollbackError, rollbackRows, beforeIdentityCount, afterIdentityCount,
      beforeOperationCount, afterOperationCount,
    };
  });

  expect(typeof result.row.id).toBe('number');
  expect(result.identity).toEqual(expect.objectContaining({
    entityType: 'oilChange',
    localId: String(result.row.id),
    remoteId: expect.stringMatching(/^legacy_legacy-oil-outbox-atomicity-account_oilChange_[0-9a-f-]{36}$/),
  }));
  expect(result.createOperation).toEqual(expect.objectContaining({
    operationType: 'create',
    baseRevision: 0,
    payload: expect.objectContaining({
      vehicleId: result.vehicleIdentity?.remoteId,
      odometer: 65000,
    }),
    dependsOnOperationIds: [result.vehicleCreate?.operationId],
  }));
  expect(result.updateOperation).toEqual(expect.objectContaining({
    operationType: 'update',
    baseRevision: 1,
    payload: expect.objectContaining({ odometer: 66000 }),
    dependsOnOperationIds: expect.arrayContaining([result.createOperation?.operationId]),
  }));
  expect(result.updatedRow).toEqual(expect.objectContaining({
    odometer: 66000, syncRevision: 2,
  }));
  expect(result.deleteOperation).toEqual(expect.objectContaining({
    operationType: 'delete',
    baseRevision: 2,
    dependsOnOperationIds: expect.arrayContaining([
      result.createOperation?.operationId,
      result.updateOperation?.operationId,
    ]),
  }));
  expect(result.deletedRow).toBeUndefined();
  expect(result.vehicleDelete?.dependsOnOperationIds).toEqual(expect.arrayContaining([
    result.createOperation?.operationId,
    result.updateOperation?.operationId,
    result.deleteOperation?.operationId,
  ]));
  expect(result.rollbackError).toContain('injected legacy Oil Change outbox failure');
  expect(result.rollbackRows).toHaveLength(0);
  expect(result.afterIdentityCount).toBe(result.beforeIdentityCount);
  expect(result.afterOperationCount).toBe(result.beforeOperationCount);
});
