import { expect, test } from '@playwright/test';

test('atomically journals maintenance record CRUD with account, Vehicle and reminder dependencies', async ({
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
    const maintenanceModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBMaintenanceRecordProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'maintenance-outbox-account';
    const vehicles = new vehicleModule.IndexedDBVehicleProvider(userId);
    const reminders = new reminderModule.IndexedDBReminderTypeProvider(userId);
    const maintenance = new maintenanceModule.IndexedDBMaintenanceRecordProvider(userId);
    const outbox = localDbModule.syncOutboxTable;

    const vehicleId = await vehicles.addVehicle({ nickname: 'Maintenance parent' });
    const vehicleCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .first();
    const reminderTypeId = await reminders.create({
      name: 'Brake Fluid',
      icon: '🛠️',
      isCustom: true,
      vehicleId,
    });
    const reminderCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'reminderType', reminderTypeId, 0],
        [userId, 'reminderType', reminderTypeId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await maintenance.addMaintenanceRecord({
      vehicleId,
      reminderTypeId,
      date: new Date('2026-12-20T00:00:00.000Z'),
      odometer: 52000,
      cost: 125,
      currency: 'USD',
      serviceProviderName: 'Test Garage',
      warrantyUntilDate: new Date('2027-12-20T00:00:00.000Z'),
      warrantyUntilOdometer: 62000,
      notes: 'Initial maintenance',
      receiptPhotos: [{ id: 'photo-ref-only', size: 128 }],
    });

    const createdLocal = await localDbModule.maintenanceRecordsTable
      .where('vehicleId')
      .equals(Number(vehicleId))
      .first();
    const localId = String(createdLocal?.id);
    const identity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'maintenanceRecord', localId])
      .first();
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'maintenanceRecord', localId, 0],
        [userId, 'maintenanceRecord', localId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await maintenance.updateMaintenanceRecord(localId, {
      notes: 'Updated maintenance',
      odometer: 53000,
    });
    const updateOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'maintenanceRecord', localId, 0],
        [userId, 'maintenanceRecord', localId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    await maintenance.deleteMaintenanceRecord(localId);
    const deleteOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'maintenanceRecord', localId, 0],
        [userId, 'maintenanceRecord', localId, Number.MAX_SAFE_INTEGER],
      )
      .last();
    const localAfterDelete = await localDbModule.maintenanceRecordsTable.get(
      Number(localId),
    );

    // Parent deletion must wait for every pending maintenance operation. Otherwise
    // a delayed child write could run after the server-side Vehicle tombstone cascade.
    await vehicles.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    // Failure after the outbox insert must roll back the local row and identity.
    const rollbackVehicleId = await vehicles.addVehicle({ nickname: 'Rollback parent' });
    const maintenanceIdentityCountBefore = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'maintenanceRecord').length;
    const maintenanceOperationCountBefore = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'maintenanceRecord').length;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry: unknown) => {
      await originalAdd(entry);
      throw new Error('injected maintenance outbox failure');
    };
    let rollbackError = '';
    try {
      await maintenance.addMaintenanceRecord({
        vehicleId: rollbackVehicleId,
        reminderTypeId: 'oil-change',
        date: new Date('2026-12-21T00:00:00.000Z'),
        odometer: 54000,
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const rollbackLocal = await localDbModule.maintenanceRecordsTable
      .where('vehicleId')
      .equals(Number(rollbackVehicleId))
      .first();
    const rollbackIdentityCount = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'maintenanceRecord').length;
    const rollbackOperationCount = (await outbox.where('userId').equals(userId).toArray()).filter(
      (operation) => operation.entityType === 'maintenanceRecord',
    ).length;

    database.close();
    return {
      vehicleCreate,
      reminderCreate,
      localId,
      createdLocal,
      identity,
      createOperation,
      updateOperation,
      deleteOperation,
      localAfterDelete,
      vehicleDelete,
      rollbackVehicleId,
      rollbackError,
      rollbackLocal,
      maintenanceIdentityCountBefore,
      maintenanceOperationCountBefore,
      rollbackIdentityCount,
      rollbackOperationCount,
    };
  });

  expect(result.identity).toEqual(
    expect.objectContaining({
      userId: 'maintenance-outbox-account',
      entityType: 'maintenanceRecord',
      localId: result.localId,
    }),
  );
  expect(result.createOperation).toEqual(
    expect.objectContaining({
      operationType: 'create',
      status: 'pending',
      remoteId: result.identity?.remoteId,
      payload: expect.objectContaining({
        userId: 'maintenance-outbox-account',
        vehicleId: result.vehicleCreate?.remoteId,
        reminderTypeId: result.reminderCreate?.remoteId,
        odometer: 52000,
        cost: 125,
        notes: 'Initial maintenance',
        receiptPhotos: [{ id: 'photo-ref-only', size: 128 }],
      }),
      dependsOnOperationIds: expect.arrayContaining([
        result.vehicleCreate?.operationId,
        result.reminderCreate?.operationId,
      ]),
    }),
  );
  expect(result.updateOperation).toEqual(
    expect.objectContaining({
      operationType: 'update',
      remoteId: result.identity?.remoteId,
      payload: expect.objectContaining({
        notes: 'Updated maintenance',
        odometer: 53000,
      }),
      dependsOnOperationIds: expect.arrayContaining([
        result.createOperation?.operationId,
      ]),
    }),
  );
  expect(result.deleteOperation).toEqual(
    expect.objectContaining({
      operationType: 'delete',
      remoteId: result.identity?.remoteId,
      payload: { vehicleId: result.vehicleCreate?.remoteId },
      dependsOnOperationIds: expect.arrayContaining([
        result.createOperation?.operationId,
        result.updateOperation?.operationId,
      ]),
    }),
  );
  expect(result.localAfterDelete).toBeUndefined();
  expect(result.vehicleDelete?.dependsOnOperationIds).toEqual(
    expect.arrayContaining([
      result.createOperation?.operationId,
      result.updateOperation?.operationId,
      result.deleteOperation?.operationId,
    ]),
  );
  expect(result.rollbackError).toContain('injected maintenance outbox failure');
  expect(result.rollbackLocal).toBeUndefined();
  expect(result.rollbackIdentityCount).toBe(result.maintenanceIdentityCountBefore);
  expect(result.rollbackOperationCount).toBe(result.maintenanceOperationCountBefore);
});
