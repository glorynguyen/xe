import { expect, test } from '@playwright/test';

test('atomically commits Vehicle, identity and outbox; rolls all three back on outbox failure', async ({ page }) => {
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
    const providerModule = await import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts');
    const database = localDbModule.default;
    const { IndexedDBVehicleProvider } = providerModule;
    await database.open();

    const userId = 'vehicle-mutation-atomicity-account';
    const provider = new IndexedDBVehicleProvider(userId);
    const outbox = localDbModule.syncOutboxTable;
    const originalAdd = outbox.add.bind(outbox);

    // Fail after the outbox row has actually been written. Dexie must abort
    // the entity and identity writes in the same transaction as well.
    outbox.add = async (entry: unknown) => {
      await originalAdd(entry);
      throw new Error('injected outbox insert failure');
    };
    let createFailure = '';
    try {
      await provider.addVehicle({ nickname: 'Must roll back' });
    } catch (error) {
      createFailure = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const afterCreateRollback = {
      vehicles: await localDbModule.vehiclesTable.count(),
      identities: await localDbModule.syncIdentityMapTable.count(),
      operations: await outbox.count(),
    };

    const vehicleId = await provider.addVehicle({ nickname: 'Atomic vehicle' });
    const createdVehicle = await localDbModule.vehiclesTable.get(Number(vehicleId));
    const createdIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'vehicle', vehicleId])
      .first();
    const createOperation = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'vehicle', vehicleId, 0], [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER])
      .first();

    // The update must also roll back after the outbox row was inserted.
    outbox.add = async (entry: unknown) => {
      await originalAdd(entry);
      throw new Error('injected update outbox failure');
    };
    let updateFailure = '';
    try {
      await provider.updateVehicle(vehicleId, { nickname: 'Must not persist' });
    } catch (error) {
      updateFailure = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const afterUpdateRollback = {
      vehicle: await localDbModule.vehiclesTable.get(Number(vehicleId)),
      identityCount: await localDbModule.syncIdentityMapTable.count(),
      operationCount: await outbox.count(),
    };

    await provider.updateVehicle(vehicleId, { nickname: 'Committed update' });
    const finalVehicle = await localDbModule.vehiclesTable.get(Number(vehicleId));
    const finalOperations = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between([userId, 'vehicle', vehicleId, 0], [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER])
      .toArray();

    database.close();
    return {
      createFailure,
      afterCreateRollback,
      vehicleId,
      createdVehicle,
      createdIdentity,
      createOperation,
      updateFailure,
      afterUpdateRollback,
      finalVehicle,
      finalOperations,
    };
  });

  expect(result.createFailure).toContain('injected outbox insert failure');
  expect(result.afterCreateRollback).toEqual({ vehicles: 0, identities: 0, operations: 0 });
  expect(result.createdVehicle).toEqual(expect.objectContaining({
    id: Number(result.vehicleId),
    userId: 'vehicle-mutation-atomicity-account',
    nickname: 'Atomic vehicle',
  }));
  expect(result.createdIdentity).toEqual(expect.objectContaining({
    userId: 'vehicle-mutation-atomicity-account',
    entityType: 'vehicle',
    localId: result.vehicleId,
  }));
  expect(result.createOperation).toEqual(expect.objectContaining({
    operationType: 'create',
    status: 'pending',
    remoteId: result.createdIdentity?.remoteId,
    payload: expect.objectContaining({ nickname: 'Atomic vehicle' }),
  }));

  expect(result.updateFailure).toContain('injected update outbox failure');
  expect(result.afterUpdateRollback.vehicle).toEqual(expect.objectContaining({
    nickname: 'Atomic vehicle',
  }));
  expect(result.afterUpdateRollback.identityCount).toBe(1);
  expect(result.afterUpdateRollback.operationCount).toBe(1);

  expect(result.finalVehicle).toEqual(expect.objectContaining({ nickname: 'Committed update' }));
  expect(result.finalOperations).toHaveLength(2);
  expect(result.finalOperations[1]).toEqual(expect.objectContaining({
    operationType: 'update',
    remoteId: result.createdIdentity?.remoteId,
    payload: expect.objectContaining({ nickname: 'Committed update' }),
  }));
});
