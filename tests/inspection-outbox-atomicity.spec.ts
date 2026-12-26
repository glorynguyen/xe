import { expect, test } from '@playwright/test';

test('atomically journals Inspection checklist and log mutations with Vehicle dependencies', async ({ page }) => {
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
    const inspectionModule = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBInspectionProvider.ts'
    );
    const database = localDbModule.default;
    await database.open();

    const userId = 'inspection-outbox-account';
    const vehicles = new vehicleModule.IndexedDBVehicleProvider(userId);
    const inspection = new inspectionModule.IndexedDBInspectionProvider(userId);
    const outbox = localDbModule.syncOutboxTable;

    const vehicleId = await vehicles.addVehicle({ nickname: 'Inspection parent' });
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

    // Simulate a checklist row created by the older offline provider before
    // identity journaling existed. Its first outbox mutation must be a create.
    await localDbModule.inspectionChecklistStatesTable.put({
      vehicleId,
      userId,
      checkedItems: {},
      updatedAt: new Date(),
    });
    await inspection.saveChecklistState(vehicleId, { 'oil-level': true });
    const checklistIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'inspectionChecklistState', vehicleId])
      .first();
    const checklistCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'inspectionChecklistState', vehicleId, 0],
        [userId, 'inspectionChecklistState', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await inspection.saveChecklistState(vehicleId, {
      'oil-level': true,
      'tire-pressure': true,
    });
    const checklistUpdate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'inspectionChecklistState', vehicleId, 0],
        [userId, 'inspectionChecklistState', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    await inspection.clearChecklistState(vehicleId);
    const checklistDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'inspectionChecklistState', vehicleId, 0],
        [userId, 'inspectionChecklistState', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();
    const localChecklistAfterDelete = await localDbModule.inspectionChecklistStatesTable.get(vehicleId);

    const logId = 'inspection-log-outbox-uuid';
    await inspection.addInspectionLog({
      id: logId,
      vehicleId,
      vehicleName: 'Inspection parent',
      date: new Date('2026-12-26T00:00:00.000Z'),
      itemCount: 3,
      totalItems: 14,
    });
    const logIdentity = await localDbModule.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([userId, 'inspectionLog', logId])
      .first();
    const logCreate = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'inspectionLog', logId, 0],
        [userId, 'inspectionLog', logId, Number.MAX_SAFE_INTEGER],
      )
      .first();

    await inspection.deleteInspectionLog(logId);
    const logDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'inspectionLog', logId, 0],
        [userId, 'inspectionLog', logId, Number.MAX_SAFE_INTEGER],
      )
      .last();
    const localLogAfterDelete = await localDbModule.inspectionLogsTable.get(logId);

    // A parent tombstone must wait for pending checklist and log operations.
    await vehicles.deleteVehicle(vehicleId);
    const vehicleDelete = await outbox
      .where('[userId+entityType+localId+sequence]')
      .between(
        [userId, 'vehicle', vehicleId, 0],
        [userId, 'vehicle', vehicleId, Number.MAX_SAFE_INTEGER],
      )
      .last();

    // Checklist state, identity and outbox must also roll back together.
    const checklistRollbackVehicleId = await vehicles.addVehicle({ nickname: 'Checklist rollback parent' });
    const checklistIdentityCountBefore = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'inspectionChecklistState').length;
    const checklistOperationCountBefore = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'inspectionChecklistState').length;
    const originalChecklistAdd = outbox.add.bind(outbox);
    outbox.add = async (entry) => {
      await originalChecklistAdd(entry);
      throw new Error('injected checklist outbox failure');
    };
    let checklistRollbackError = '';
    try {
      await inspection.saveChecklistState(checklistRollbackVehicleId, { 'oil-level': true });
    } catch (error) {
      checklistRollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalChecklistAdd;
    }

    // Force a failure after an outbox insert to prove log, identity and outbox roll back together.
    const rollbackVehicleId = await vehicles.addVehicle({ nickname: 'Inspection rollback parent' });
    const identityCountBefore = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'inspectionLog').length;
    const operationCountBefore = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'inspectionLog').length;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry) => {
      await originalAdd(entry);
      throw new Error('injected inspection outbox failure');
    };
    let rollbackError = '';
    try {
      await inspection.addInspectionLog({
        id: 'inspection-log-rollback',
        vehicleId: rollbackVehicleId,
        vehicleName: 'Inspection rollback parent',
        date: new Date(),
        itemCount: 1,
        totalItems: 14,
      });
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const rollbackLocal = await localDbModule.inspectionLogsTable.get('inspection-log-rollback');
    const identityCountAfter = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'inspectionLog').length;
    const operationCountAfter = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'inspectionLog').length;
    const checklistRollbackLocal = await localDbModule.inspectionChecklistStatesTable.get(checklistRollbackVehicleId);
    const checklistIdentityCountAfter = (await localDbModule.syncIdentityMapTable
      .where('userId')
      .equals(userId)
      .toArray()).filter((entry) => entry.entityType === 'inspectionChecklistState').length;
    const checklistOperationCountAfter = (await outbox.where('userId').equals(userId).toArray())
      .filter((operation) => operation.entityType === 'inspectionChecklistState').length;
    database.close();

    return {
      vehicleCreate,
      vehicleIdentity,
      checklistIdentity,
      checklistCreate,
      checklistUpdate,
      checklistDelete,
      localChecklistAfterDelete,
      logIdentity,
      logCreate,
      logDelete,
      localLogAfterDelete,
      vehicleDelete,
      checklistRollbackVehicleId,
      checklistRollbackError,
      checklistIdentityCountBefore,
      checklistOperationCountBefore,
      checklistRollbackLocal,
      checklistIdentityCountAfter,
      checklistOperationCountAfter,
      rollbackVehicleId,
      rollbackError,
      rollbackLocal,
      identityCountBefore,
      identityCountAfter,
      operationCountBefore,
      operationCountAfter,
    };
  });

  expect(result.checklistIdentity).toEqual(expect.objectContaining({
    userId: 'inspection-outbox-account',
    entityType: 'inspectionChecklistState',
    localId: expect.any(String),
    remoteId: `inspection-outbox-account_${result.vehicleIdentity?.remoteId}`,
  }));
  expect(result.checklistCreate).toEqual(expect.objectContaining({
    operationType: 'create',
    status: 'pending',
    remoteId: result.checklistIdentity?.remoteId,
    payload: expect.objectContaining({
      userId: 'inspection-outbox-account',
      vehicleId: result.vehicleIdentity?.remoteId,
      checkedItems: { 'oil-level': true },
    }),
    dependsOnOperationIds: [result.vehicleCreate?.operationId],
  }));
  expect(result.checklistUpdate).toEqual(expect.objectContaining({
    operationType: 'update',
    payload: expect.objectContaining({
      checkedItems: { 'oil-level': true, 'tire-pressure': true },
    }),
    dependsOnOperationIds: expect.arrayContaining([result.checklistCreate?.operationId]),
  }));
  expect(result.checklistDelete).toEqual(expect.objectContaining({
    operationType: 'delete',
    payload: { vehicleId: result.vehicleIdentity?.remoteId },
    dependsOnOperationIds: expect.arrayContaining([
      result.checklistCreate?.operationId,
      result.checklistUpdate?.operationId,
    ]),
  }));
  expect(result.localChecklistAfterDelete).toBeUndefined();

  expect(result.logIdentity).toEqual(expect.objectContaining({
    entityType: 'inspectionLog',
    localId: 'inspection-log-outbox-uuid',
    remoteId: 'inspection-log-outbox-uuid',
  }));
  expect(result.logCreate).toEqual(expect.objectContaining({
    operationType: 'create',
    payload: expect.objectContaining({
      vehicleId: result.vehicleIdentity?.remoteId,
      vehicleName: 'Inspection parent',
      itemCount: 3,
      totalItems: 14,
    }),
    dependsOnOperationIds: [result.vehicleCreate?.operationId],
  }));
  expect(result.logDelete).toEqual(expect.objectContaining({
    operationType: 'delete',
    payload: { vehicleId: result.vehicleIdentity?.remoteId },
    dependsOnOperationIds: expect.arrayContaining([result.logCreate?.operationId, result.vehicleCreate?.operationId]),
  }));
  expect(result.localLogAfterDelete).toBeUndefined();

  expect(result.vehicleDelete?.dependsOnOperationIds).toEqual(expect.arrayContaining([
    result.checklistCreate?.operationId,
    result.checklistUpdate?.operationId,
    result.checklistDelete?.operationId,
    result.logCreate?.operationId,
    result.logDelete?.operationId,
  ]));
  expect(result.checklistRollbackError).toContain('injected checklist outbox failure');
  expect(result.checklistRollbackLocal).toBeUndefined();
  expect(result.checklistIdentityCountAfter).toBe(result.checklistIdentityCountBefore);
  expect(result.checklistOperationCountAfter).toBe(result.checklistOperationCountBefore);
  expect(result.rollbackError).toContain('injected inspection outbox failure');
  expect(result.rollbackLocal).toBeUndefined();
  expect(result.identityCountAfter).toBe(result.identityCountBefore);
  expect(result.operationCountAfter).toBe(result.operationCountBefore);
});
