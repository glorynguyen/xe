import { expect, test } from '@playwright/test';

test('atomically journals Vehicle document CRUD with Vehicle dependencies and rollback', async ({ page }) => {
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
    const documentModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleDocumentProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'vehicle-document-outbox-account';
    const vehicles = new vehicleModule.IndexedDBVehicleProvider(userId);
    const documents = new documentModule.IndexedDBVehicleDocumentProvider(userId);
    const outbox = localDbModule.syncOutboxTable;

    const vehicleId = await vehicles.addVehicle({ nickname: 'Document parent' });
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

    await documents.addVehicleDocument({
      vehicleId,
      type: 'insurance',
      title: 'Insurance policy',
      provider: 'Example insurer',
      expiryDate: new Date('2027-12-31T00:00:00.000Z'),
      notes: 'Initial policy',
    });
    const createdLocal = (await localDbModule.vehicleDocumentsTable
      .where('userId')
      .equals(userId)
      .toArray())[0];
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'vehicleDocument', createdLocal.id])
      .first();
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicleDocument', createdLocal.id, 0],
        [userId, 'vehicleDocument', createdLocal.id, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await documents.updateVehicleDocument(createdLocal.id, {
      title: 'Updated insurance policy',
      notes: 'Renewal details',
    });
    const updateOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicleDocument', createdLocal.id, 0],
        [userId, 'vehicleDocument', createdLocal.id, Number.MAX_SAFE_INTEGER],
      )
      .last();
    const updatedLocal = await localDbModule.vehicleDocumentsTable.get(createdLocal.id);

    await documents.deleteVehicleDocument(createdLocal.id);
    const deleteOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicleDocument', createdLocal.id, 0],
        [userId, 'vehicleDocument', createdLocal.id, Number.MAX_SAFE_INTEGER],
      )
      .last();
    const deletedLocal = await localDbModule.vehicleDocumentsTable.get(createdLocal.id);

    await vehicles.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    const rollbackVehicleId = await vehicles.addVehicle({ nickname: 'Document rollback parent' });
    const beforeIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'vehicleDocument').length;
    const beforeOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'vehicleDocument').length;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry) => {
      await originalAdd(entry);
      throw new Error('injected vehicle document outbox failure');
    };
    let rollbackError = '';
    try {
      await documents.addVehicleDocument({
        vehicleId: rollbackVehicleId,
        type: 'registration',
        title: 'Rollback registration',
        expiryDate: new Date('2028-01-01T00:00:00.000Z'),
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const rollbackRows = await localDbModule.vehicleDocumentsTable
      .where('userId')
      .equals(userId)
      .toArray();
    const afterIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'vehicleDocument').length;
    const afterOperationCount = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'vehicleDocument').length;
    database.close();

    return {
      vehicleCreate,
      vehicleIdentity,
      identity,
      createOperation,
      updateOperation,
      updatedLocal,
      deleteOperation,
      deletedLocal,
      vehicleDelete,
      rollbackVehicleId,
      rollbackError,
      rollbackRows,
      beforeIdentityCount,
      afterIdentityCount,
      beforeOperationCount,
      afterOperationCount,
    };
  });

  expect(result.identity).toEqual(expect.objectContaining({
    userId: 'vehicle-document-outbox-account',
    entityType: 'vehicleDocument',
    localId: expect.any(String),
    remoteId: result.identity?.localId,
  }));
  expect(result.createOperation).toEqual(expect.objectContaining({
    operationType: 'create',
    remoteId: result.identity?.remoteId,
    payload: expect.objectContaining({
      userId: 'vehicle-document-outbox-account',
      vehicleId: result.vehicleIdentity?.remoteId,
      title: 'Insurance policy',
      provider: 'Example insurer',
    }),
    dependsOnOperationIds: [result.vehicleCreate?.operationId],
  }));
  expect(result.updateOperation).toEqual(expect.objectContaining({
    operationType: 'update',
    remoteId: result.identity?.remoteId,
    payload: expect.objectContaining({
      vehicleId: result.vehicleIdentity?.remoteId,
      title: 'Updated insurance policy',
      notes: 'Renewal details',
    }),
    dependsOnOperationIds: expect.arrayContaining([result.createOperation?.operationId]),
  }));
  expect(result.updatedLocal).toEqual(expect.objectContaining({
    title: 'Updated insurance policy',
    notes: 'Renewal details',
  }));
  expect(result.deleteOperation).toEqual(expect.objectContaining({
    operationType: 'delete',
    remoteId: result.identity?.remoteId,
    payload: { vehicleId: result.vehicleIdentity?.remoteId },
    dependsOnOperationIds: expect.arrayContaining([
      result.createOperation?.operationId,
      result.updateOperation?.operationId,
    ]),
  }));
  expect(result.deletedLocal).toBeUndefined();
  expect(result.vehicleDelete?.dependsOnOperationIds).toEqual(expect.arrayContaining([
    result.createOperation?.operationId,
    result.updateOperation?.operationId,
    result.deleteOperation?.operationId,
  ]));
  expect(result.rollbackError).toContain('injected vehicle document outbox failure');
  expect(result.rollbackRows).toHaveLength(0);
  expect(result.afterIdentityCount).toBe(result.beforeIdentityCount);
  expect(result.afterOperationCount).toBe(result.beforeOperationCount);
});
