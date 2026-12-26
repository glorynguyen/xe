import { expect, test, type Page } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

async function prepareBlankAuthenticatedPage(page: Page) {
  // Chromium gates requests from the local Vite origin to the Firestore
  // Emulator's loopback address behind Local Network Access permission.
  // Grant it to this test origin instead of proxying SDK traffic through a
  // wildcard-CORS route (Firestore's credentialed Listen requests reject that).
  await page.context().grantPermissions(['local-network-access'], {
    origin: 'http://127.0.0.1:5173',
  });

  // Surface errors swallowed by the migration's per-record recovery so CI shows
  // the original Firestore Rules/transaction failure instead of only counts.
  page.on('console', (message) => {
    if (message.type() === 'error') console.log(`[browser console] ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    console.log(`[browser pageerror] ${error.stack || error.message}`);
  });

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
  await page.unroute('**/*');
}

test('initial migration maps numeric Dexie reminder IDs to remote IDs consistently', async ({ page }) => {
  const email = `migration-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const user = await createTestUser(email, 'password123');
  expect(user).toBeTruthy();
  await signInTestUser(page, email, 'password123');
  await prepareBlankAuthenticatedPage(page);

  const result = await page.evaluate(async (userId) => {
    const harness = await import(/* @vite-ignore */ '/tests/utils/vehicle-migration-harness.ts');
    return harness.migrateNumericReminderTypeReferences(userId);
  }, user!.localId);

  expect(result.migration).toMatchObject({
    success: true,
    vehiclesMigrated: 1,
    recordsMigrated: 1,
    typesMigrated: 1,
    errors: [],
  });
  expect(result.vehicles).toHaveLength(1);
  expect(result.reminderTypes).toHaveLength(1);
  expect(result.maintenanceRecords).toHaveLength(1);
  expect(result.inspectionStates).toHaveLength(1);

  const expectedMaintenanceRecordId = `legacy_${user!.localId}_maintenanceRecord_${encodeURIComponent(
    result.localMaintenanceRecordId,
  )}`;
  expect(result.migrationMaintenanceIdentities).toEqual(expect.arrayContaining([
    expect.objectContaining({
      entityType: 'maintenanceRecord',
      localId: result.localMaintenanceRecordId,
      remoteId: expectedMaintenanceRecordId,
    }),
  ]));
  expect(result.materializedMaintenanceIdentities).toEqual(expect.arrayContaining([
    expect.objectContaining({
      entityType: 'maintenanceRecord',
      remoteId: expectedMaintenanceRecordId,
    }),
  ]));

  expect(result.maintenanceRecords[0]).toEqual(expect.objectContaining({
    serviceProviderName: 'Migration Garage',
    serviceProviderPhone: '+1-555-0100',
    serviceProviderAddress: '10 Test Street',
    warrantyUntilDate: '2027-12-26T00:00:00.000Z',
    warrantyUntilOdometer: 22000,
  }));
  expect(result.materializedMaintenanceRecords[0]).toEqual(expect.objectContaining({
    serviceProviderName: 'Migration Garage',
    serviceProviderPhone: '+1-555-0100',
    serviceProviderAddress: '10 Test Street',
    warrantyUntilDate: '2027-12-26T00:00:00.000Z',
    warrantyUntilOdometer: 22000,
  }));

  expect(result.materializedMaintenanceUpdateOperation).toEqual(
    expect.objectContaining({
      operationType: 'update',
      remoteId: expectedMaintenanceRecordId,
      payload: expect.objectContaining({ notes: 'Updated after cloud materialization' }),
    }),
  );
  expect(result.materializedMaintenanceDeleteOperation).toEqual(
    expect.objectContaining({
      operationType: 'delete',
      remoteId: expectedMaintenanceRecordId,
      dependsOnOperationIds: expect.arrayContaining([
        result.materializedMaintenanceUpdateOperation.operationId,
      ]),
    }),
  );
  expect(result.inspectionLogs).toHaveLength(1);
  expect(result.vehicleDocuments).toHaveLength(1);

  const vehicle = result.vehicles[0];
  const reminderType = result.reminderTypes[0];
  const maintenanceRecord = result.maintenanceRecords[0];

  expect(reminderType.vehicleId).toBe(vehicle.id);
  expect(vehicle.reminderIntervals).toEqual({
    [reminderType.id]: { km: 4500, days: 180 },
  });
  expect(maintenanceRecord.vehicleId).toBe(vehicle.id);
  expect(maintenanceRecord.reminderTypeId).toBe(reminderType.id);
  expect(reminderType.id).not.toBe(result.localReminderTypeId);

  expect(result.inspectionStates[0]).toEqual(expect.objectContaining({
    id: `${user!.localId}_${vehicle.id}`,
    userId: user!.localId,
    vehicleId: vehicle.id,
  }));
  expect(result.inspectionLogs[0]).toEqual(expect.objectContaining({
    id: `legacy_${user!.localId}_inspectionLog_${encodeURIComponent(result.localInspectionLogId)}`,
    userId: user!.localId,
    vehicleId: vehicle.id,
  }));
  expect(result.migrationInspectionIdentities).toEqual(expect.arrayContaining([
    expect.objectContaining({
      entityType: 'inspectionChecklistState',
      localId: result.localVehicleId,
      remoteId: `${user!.localId}_${vehicle.id}`,
    }),
    expect.objectContaining({
      entityType: 'inspectionLog',
      localId: result.localInspectionLogId,
      remoteId: `legacy_${user!.localId}_inspectionLog_${encodeURIComponent(result.localInspectionLogId)}`,
    }),
  ]));
  expect(result.materializedInspectionIdentities).toEqual(expect.arrayContaining([
    expect.objectContaining({
      entityType: 'inspectionChecklistState',
      remoteId: `${user!.localId}_${vehicle.id}`,
    }),
    expect.objectContaining({
      entityType: 'inspectionLog',
      remoteId: `legacy_${user!.localId}_inspectionLog_${encodeURIComponent(result.localInspectionLogId)}`,
    }),
  ]));
  const migratedDocument = result.vehicleDocuments[0];
  const expectedDocumentId = `legacy_${user!.localId}_vehicleDocument_migration-vehicle-document`;
  expect(migratedDocument).toEqual(expect.objectContaining({
    id: expectedDocumentId,
    userId: user!.localId,
    vehicleId: vehicle.id,
    title: 'Migration insurance policy',
  }));
  expect(result.migrationVehicleDocumentIdentities).toEqual(expect.arrayContaining([
    expect.objectContaining({
      entityType: 'vehicleDocument',
      localId: 'migration-vehicle-document',
      remoteId: expectedDocumentId,
    }),
  ]));
  expect(result.materializedVehicleDocumentIdentities).toEqual(expect.arrayContaining([
    expect.objectContaining({
      entityType: 'vehicleDocument',
      localId: expectedDocumentId,
      remoteId: expectedDocumentId,
    }),
  ]));
});

test('initial migration recovers an interrupted legacy reminder type link without changing its document ID', async ({ page }) => {
  const email = `migration-recovery-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const user = await createTestUser(email, 'password123');
  expect(user).toBeTruthy();
  await signInTestUser(page, email, 'password123');
  await prepareBlankAuthenticatedPage(page);

  const result = await page.evaluate(async (userId) => {
    const harness = await import(/* @vite-ignore */ '/tests/utils/vehicle-migration-harness.ts');
    return harness.migrateNumericReminderTypeReferences(userId, true);
  }, user!.localId);

  expect(result.migration).toMatchObject({
    success: true,
    vehiclesMigrated: 1,
    recordsMigrated: 1,
    typesMigrated: 1,
    errors: [],
  });
  expect(result.legacyReminderTypeDocumentId).toBeTruthy();
  expect(result.reminderTypes).toHaveLength(1);
  expect(result.maintenanceRecords).toHaveLength(1);

  const reminderType = result.reminderTypes[0];
  const vehicle = result.vehicles[0];
  const maintenanceRecord = result.maintenanceRecords[0];

  // The deterministic ID survives recovery, so existing references remain valid.
  expect(reminderType.id).toBe(result.legacyReminderTypeDocumentId);
  expect(reminderType.vehicleId).toBe(vehicle.id);
  expect(maintenanceRecord.reminderTypeId).toBe(reminderType.id);
  expect(maintenanceRecord.vehicleId).toBe(vehicle.id);
});
