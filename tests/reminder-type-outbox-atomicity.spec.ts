import { expect, test } from '@playwright/test';

test('atomically journals custom reminder type create, update and delete with parent dependencies', async ({
  page,
}) => {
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
    const reminderModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBReminderTypeProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'reminder-type-outbox-account';
    const vehicleProvider = new vehicleModule.IndexedDBVehicleProvider(userId);
    const reminderProvider = new reminderModule.IndexedDBReminderTypeProvider(userId);
    const vehicleId = await vehicleProvider.addVehicle({ nickname: 'Reminder parent' });
    const outbox = localDbModule.syncOutboxTable;
    const vehicleCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    const reminderId = await reminderProvider.create({
      name: 'Brake Fluid',
      icon: '🛠️',
      isCustom: true,
      vehicleId,
      defaultIntervalKm: 30000,
    });
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'reminderType', reminderId])
      .first();
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', reminderId, 0],
        [userId, 'reminderType', reminderId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await reminderProvider.update(reminderId, { name: 'Brake Fluid Service' });
    const updateOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', reminderId, 0],
        [userId, 'reminderType', reminderId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    await reminderProvider.delete(reminderId);
    const operations = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', reminderId, 0],
        [userId, 'reminderType', reminderId, Number.MAX_SAFE_INTEGER],
      )
      .toArray();
    const localAfterDelete = await localDbModule.reminderTypesTable.get(reminderId);

    // A failed outbox insert must roll back both the local row and its identity.
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry: unknown) => {
      await originalAdd(entry);
      throw new Error('injected reminder outbox failure');
    };
    let rollbackError = '';
    try {
      await reminderProvider.create({
        name: 'Rollback Reminder',
        icon: '⚙️',
        isCustom: true,
        vehicleId,
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const rollbackLocal = await localDbModule.reminderTypesTable.get('rollback-reminder');
    const rollbackIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'reminderType', 'rollback-reminder'])
      .first();
    const rollbackOperations = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', 'rollback-reminder', 0],
        [userId, 'reminderType', 'rollback-reminder', Number.MAX_SAFE_INTEGER],
      )
      .toArray();

    database.close();
    return {
      vehicleId,
      vehicleCreate,
      reminderId,
      identity,
      createOperation,
      updateOperation,
      operations,
      localAfterDelete,
      rollbackError,
      rollbackLocal,
      rollbackIdentity,
      rollbackOperations,
    };
  });

  expect(result.vehicleCreate?.operationType).toBe('create');
  expect(result.identity).toEqual(
    expect.objectContaining({
      userId: 'reminder-type-outbox-account',
      entityType: 'reminderType',
      localId: result.reminderId,
    }),
  );
  expect(result.createOperation).toEqual(
    expect.objectContaining({
      operationType: 'create',
      status: 'pending',
      remoteId: result.identity?.remoteId,
      payload: expect.objectContaining({
        name: 'Brake Fluid',
        vehicleId: result.vehicleCreate?.remoteId,
      }),
      dependsOnOperationIds: [result.vehicleCreate?.operationId],
    }),
  );
  expect(result.updateOperation).toEqual(
    expect.objectContaining({
      operationType: 'update',
      payload: expect.objectContaining({ name: 'Brake Fluid Service' }),
    }),
  );
  expect(result.updateOperation?.dependsOnOperationIds).toContain(
    result.createOperation?.operationId,
  );
  expect(result.operations.map((operation: { operationType: string }) => operation.operationType)).toEqual([
    'create',
    'update',
    'delete',
  ]);
  expect(result.operations[2].dependsOnOperationIds).toContain(
    result.createOperation?.operationId,
  );
  expect(result.operations[2].dependsOnOperationIds).toContain(
    result.updateOperation?.operationId,
  );
  expect(result.localAfterDelete).toBeUndefined();

  expect(result.rollbackError).toContain('injected reminder outbox failure');
  expect(result.rollbackLocal).toBeUndefined();
  expect(result.rollbackIdentity).toBeUndefined();
  expect(result.rollbackOperations).toHaveLength(0);
});
