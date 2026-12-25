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

  await expect(page.locator('.vehicle-card').filter({ hasText: vehicleName })).toBeVisible();
  await expect
    .poll(async () => {
      const rows = (await readIndexedDB(page, DB_NAME, 'vehicles')) as Array<{
        userId?: string;
        nickname: string;
      }>;
      return rows.some((row) => row.nickname === vehicleName && row.userId === signedIn.localId);
    })
    .toBe(true);

  // Observe the dashboard's loading cycle before reconnecting so a transient empty
  // render cannot be mistaken for a completed Firestore snapshot.
  const dashboardLoadCycle = page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        let sawLoading = false;
        const timeout = window.setTimeout(() => {
          observer.disconnect();
          reject(new Error('Dashboard did not finish its provider reload after reconnect'));
        }, 30000);
        const observer = new MutationObserver(() => {
          const loading = document.querySelector('.dashboard .loading-state');
          if (loading) {
            sawLoading = true;
          } else if (sawLoading) {
            window.clearTimeout(timeout);
            observer.disconnect();
            resolve();
          }
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style'],
        });
      }),
  );

  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine === true);
  await dashboardLoadCycle;

  // The loading cycle completed only after the Firestore-backed provider delivered
  // its first snapshot; now the local-only vehicle must be absent.
  await expect(page.locator('.vehicle-card').filter({ hasText: vehicleName })).toHaveCount(0);

  // Observe the next document's dashboard load from before application code runs.
  // This avoids treating the initial empty/loading render after reload as a cloud result.
  await page.addInitScript(() => {
    const state = { sawLoading: false, completed: false };
    Object.defineProperty(window, '__offlineSyncDashboardLoad', { value: state });
    const observer = new MutationObserver(() => {
      const loading = document.querySelector('.dashboard .loading-state');
      if (loading) {
        state.sawLoading = true;
      } else if (state.sawLoading) {
        state.completed = true;
        observer.disconnect();
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
  });

  // A reload must still select Firestore for the signed-in online user.
  await page.reload();
  await ensureOnDashboard(page);
  await page.waitForFunction(
    () =>
      (window as Window & { __offlineSyncDashboardLoad?: { completed: boolean } })
        .__offlineSyncDashboardLoad?.completed === true,
    { timeout: 30000 },
  );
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

  // The local record remains on-device; the provider switch hides it rather than deleting it.
  const localRows = (await readIndexedDB(page, DB_NAME, 'vehicles')) as Array<{
    userId?: string;
    nickname: string;
  }>;
  expect(localRows).toEqual(
    expect.arrayContaining([expect.objectContaining({ userId: signedIn.localId, nickname: vehicleName })]),
  );
});
