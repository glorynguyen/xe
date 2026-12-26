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

    const otherAccountVehicleProvider = new vehicleModule.IndexedDBVehicleProvider(
      'another-account',
    );
    const foreignVehicleId = await otherAccountVehicleProvider.addVehicle({
      nickname: 'Foreign account vehicle',
    });
    let foreignParentError = '';
    try {
      await reminderProvider.create({
        name: 'Foreign Vehicle Type',
        icon: '🚫',
        isCustom: true,
        vehicleId: foreignVehicleId,
      });
    } catch (error) {
      foreignParentError = error instanceof Error ? error.message : String(error);
    }
    const foreignTypeLocal = await localDbModule.reminderTypesTable.get('foreign-vehicle-type');

    const recreatedReminderId = await reminderProvider.create({
      name: 'Brake Fluid',
      icon: '🛠️',
      isCustom: true,
      vehicleId,
    });
    const recreatedIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'reminderType', recreatedReminderId])
      .first();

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

    // A Vehicle mutation that references a pending global custom type must wait
    // for that type's create operation before it can be replayed.
    const globalTypeId = await reminderProvider.create({
      name: 'Global Service',
      icon: '🌐',
      isCustom: true,
    });
    const globalTypeCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', globalTypeId, 0],
        [userId, 'reminderType', globalTypeId, Number.MAX_SAFE_INTEGER],
      )
      .first();
    const vehicleWithCustomIntervalId = await vehicleProvider.addVehicle({
      nickname: 'Vehicle with custom interval',
      reminderIntervals: { [globalTypeId]: { km: 12000 } },
    });
    const vehicleWithCustomIntervalCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleWithCustomIntervalId, 0],
        [userId, 'vehicle', vehicleWithCustomIntervalId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    // Vehicle deletion must wait for pending vehicle-scoped reminder writes,
    // otherwise a delayed child create could run after the server cascade.
    const cascadeTypeId = await reminderProvider.create({
      name: 'Vehicle Cascade Type',
      icon: '🔧',
      isCustom: true,
      vehicleId,
    });
    const cascadeTypeCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', cascadeTypeId, 0],
        [userId, 'reminderType', cascadeTypeId, Number.MAX_SAFE_INTEGER],
      )
      .first();
    await vehicleProvider.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();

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
      foreignParentError,
      foreignTypeLocal,
      recreatedReminderId,
      recreatedIdentity,
      rollbackError,
      rollbackLocal,
      rollbackIdentity,
      rollbackOperations,
      globalTypeCreate,
      vehicleWithCustomIntervalCreate,
      cascadeTypeCreate,
      vehicleDelete,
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
  expect(result.foreignParentError).toContain('must reference a Vehicle owned by this account');
  expect(result.foreignTypeLocal).toBeUndefined();
  expect(result.recreatedReminderId).not.toBe(result.reminderId);
  expect(result.recreatedIdentity).toEqual(
    expect.objectContaining({
      entityType: 'reminderType',
      localId: result.recreatedReminderId,
    }),
  );

  expect(result.rollbackError).toContain('injected reminder outbox failure');
  expect(result.rollbackLocal).toBeUndefined();
  expect(result.rollbackIdentity).toBeUndefined();
  expect(result.rollbackOperations).toHaveLength(0);

  expect(result.vehicleWithCustomIntervalCreate).toEqual(
    expect.objectContaining({
      operationType: 'create',
      payload: expect.objectContaining({
        reminderIntervals: {
          [result.globalTypeCreate?.remoteId]: { km: 12000 },
        },
      }),
      dependsOnOperationIds: [result.globalTypeCreate?.operationId],
    }),
  );
  expect(result.vehicleDelete?.operationType).toBe('delete');
  expect(result.vehicleDelete?.dependsOnOperationIds).toContain(
    result.cascadeTypeCreate?.operationId,
  );
});
