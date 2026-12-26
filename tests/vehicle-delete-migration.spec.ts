import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

async function prepareBlankAuthenticatedPage(page: Parameters<typeof test>[0] extends never ? never : any) {
  // Surface errors swallowed by the migration's per-record recovery so CI shows
  // the original Firestore Rules/transaction failure instead of only counts.
  page.on('console', (message: any) => {
    if (message.type() === 'error') console.log(`[browser console] ${message.text()}`);
  });
  page.on('pageerror', (error: Error) => {
    console.log(`[browser pageerror] ${error.stack || error.message}`);
  });

  await page.route('**/*', async (route: any) => {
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
  await prepareBlankAuthenticatedPage(page);

  // The fixture uses the Emulator owner credential. Proxy the browser request
  // through Playwright's Node-side request so the cross-origin browser CORS
  // preflight does not make a valid Emulator REST call fail in Chromium.
  await page.route('http://127.0.0.1:8081/**', async (route: any) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
          'access-control-allow-headers': 'authorization,content-type',
        },
      });
      return;
    }
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        'access-control-allow-origin': '*',
      },
    });
  });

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
