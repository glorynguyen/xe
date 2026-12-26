import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { clearIndexedDB, readIndexedDB } from './utils/db';
import { ensureOnDashboard } from './fixtures';

const DB_NAME = 'OilReminderDB';
const PROJECT_ID = 'demo-test-project';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';

test('offline vehicle creation is not delivered to Firestore after reconnect and reload', async ({
  page,
  context,
  request,
}) => {
  const email = `offline-sync-${Date.now()}@example.com`;
  const password = 'password123';
  const vehicleName = `Offline-only vehicle ${Date.now()}`;

  // Chromium requires an explicit Local Network Access grant for browser requests
  // from the Vite origin to the Auth/Firestore Emulator loopback ports.
  await context.grantPermissions(['local-network-access'], {
    origin: 'http://127.0.0.1:5173',
  });

  // Surface runtime failures instead of reducing a startup crash to a missing header.
  page.on('console', (message) => {
    if (message.type() === 'error') console.log(`[browser console] ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    console.log(`[browser pageerror] ${error.stack || error.message}`);
  });
  page.on('requestfailed', (request) => {
    console.log(`[browser requestfailed] ${request.method()} ${request.url()}: ${request.failure()?.errorText}`);
  });

  // Clear this browser's local database before the app opens its connection. The emulator
  // is intentionally not globally reset: this test uses a unique account and vehicle name.
  await page.goto('/robots.txt');
  await clearIndexedDB(page, DB_NAME);

  const createdUser = await createTestUser(email, password);
  if (!createdUser) throw new Error('Auth Emulator must create the test account');

  await page.addInitScript((uid: string) => {
    window.localStorage.setItem('installPromptDismissed', 'permanent');
    // Bypass the one-time legacy migration prompt so this test isolates incremental
    // offline mutation delivery, not the separate initial migration flow.
    window.localStorage.setItem(`migration_completed_${uid}`, 'true');
  }, createdUser.localId);
  const signedIn = await signInTestUser(page, email, password);
  expect(signedIn.localId, 'Auth Emulator sign-in must return the created user ID').toBe(
    createdUser.localId,
  );

  // The auth state and migration marker are initialized before application code.
  await page.goto('/');
  await ensureOnDashboard(page);

  await context.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);

  await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
  await page.locator('input#nickname').fill(vehicleName);
  await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

  const vehicleCard = page.locator('.vehicle-card').filter({ hasText: vehicleName });
  await expect(vehicleCard).toBeVisible();
  await expect
    .poll(async () => {
      const rows = (await readIndexedDB(page, DB_NAME, 'vehicles')) as Array<{
        userId?: string;
        nickname: string;
      }>;
      return rows.some((row) => row.nickname === vehicleName && row.userId === signedIn.localId);
    })
    .toBe(true);

  // Observe a real Dashboard loading cycle triggered by useVehicles handling the online
  // event. Waiting for this cycle prevents an immediate "not visible" assertion from
  // passing before the Firestore provider has replaced the IndexedDB provider.
  const dashboardLoadCycle = page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        let sawLoading = Boolean(document.querySelector('.dashboard .loading-state'));
        const observer = new MutationObserver(() => {
          const isLoading = Boolean(document.querySelector('.dashboard .loading-state'));
          if (isLoading) sawLoading = true;
          if (sawLoading && !isLoading) {
            observer.disconnect();
            window.clearTimeout(timeout);
            resolve();
          }
        });
        const timeout = window.setTimeout(() => {
          observer.disconnect();
          reject(new Error('Dashboard did not complete its provider-switch loading cycle'));
        }, 15000);
        observer.observe(document.body, { childList: true, subtree: true });
      }),
  );

  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine === true);
  await dashboardLoadCycle;

  // The online event has now caused the Dashboard to receive its Firestore-backed state.
  // The offline-only record is hidden by the provider switch, not deleted from IndexedDB.
  await expect(vehicleCard).toHaveCount(0);

  // Reload while online to verify the same state survives a fresh application startup.
  await page.reload();
  await ensureOnDashboard(page);
  await expect(page.locator('.vehicle-card').filter({ hasText: vehicleName })).toHaveCount(0);

  // Confirm the data was not delivered to the cloud, independently of the UI.
  const cloudResponse = await request.post(
    `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      headers: { Authorization: `Bearer ${signedIn.idToken}` },
      data: {
        structuredQuery: {
          from: [{ collectionId: 'vehicles' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'userId' },
              op: 'EQUAL',
              value: { stringValue: signedIn.localId },
            },
          },
        },
      },
    },
  );
  expect(cloudResponse.ok(), 'Firestore Emulator owner-scoped query should succeed').toBe(true);
  const cloudData = await cloudResponse.json();
  const cloudVehicles = Array.isArray(cloudData)
    ? cloudData.map((entry: { document?: Record<string, unknown> }) => entry.document).filter(Boolean)
    : [];
  expect(
    cloudVehicles.some((document: { fields?: { nickname?: { stringValue?: string } } }) =>
      document.fields?.nickname?.stringValue === vehicleName,
    ),
    'offline-created vehicle must not exist in Firestore before an outbox/replay implementation',
  ).toBe(false);

  // Confirm the record is still present locally under the signed-in account.
  const localRows = (await readIndexedDB(page, DB_NAME, 'vehicles')) as Array<{
    userId?: string;
    nickname: string;
  }>;
  expect(localRows).toEqual(
    expect.arrayContaining([expect.objectContaining({ userId: signedIn.localId, nickname: vehicleName })]),
  );
});
