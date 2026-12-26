import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('initial migration maps numeric Dexie reminder IDs to remote IDs consistently', async ({ page }) => {
  const email = `migration-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const user = await createTestUser(email, 'password123');
  expect(user).toBeTruthy();
  await signInTestUser(page, email, 'password123');

  // Keep the app origin blank so application startup cannot race the test's
  // explicit Auth, IndexedDB and Firestore emulator setup.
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
});


test('initial migration recovers an interrupted legacy reminder type link without changing its document ID', async ({ page }) => {
  const email = `migration-recovery-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const user = await createTestUser(email, 'password123');
  expect(user).toBeTruthy();
  await signInTestUser(page, email, 'password123');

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
