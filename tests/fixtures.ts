import { test as base } from '@playwright/test';

type MyFixtures = {
  authenticatedPage: { email: string; password: string };
};

export const test = base.extend<MyFixtures>({
  // This fixture will provide a page that is already signed in
  authenticatedPage: async ({ page: _page }, use) => {
    const email = `test-${Date.now()}@example.com`;
    const password = 'password123';

    // In a real scenario, you might want to reuse a single user
    // or create one per test if isolation is needed.
    // For now, let's keep it simple.
    await use({ email, password });
  },
});

async function waitForSplashToStopBlocking(page: any) {
  await base
    .expect(async () => {
      const isBlocking = await page.locator('.splash-screen').evaluateAll((elements: Element[]) => {
        return elements.some((element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();

          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            style.pointerEvents !== 'none' &&
            Number(style.opacity || '1') > 0 &&
            rect.width > 0 &&
            rect.height > 0
          );
        });
      });

      base.expect(isBlocking).toBe(false);
    })
    .toPass({ timeout: 30000, intervals: [100, 250, 500, 1000] });
}

async function waitForAppEntryPoint(dashboardHeader: any, tryWithoutBtn: any, todayPage: any) {
  await base
    .expect(async () => {
      const dashboardVisible = await dashboardHeader.isVisible().catch(() => false);
      const landingVisible = await tryWithoutBtn.isVisible().catch(() => false);
      const todayVisible = await todayPage.isVisible().catch(() => false);

      base.expect(dashboardVisible || landingVisible || todayVisible).toBe(true);
    })
    .toPass({ timeout: 30000, intervals: [250, 500, 1000] });
}

export async function ensureOnDashboard(page: any) {
  const url = page.url();
  if (url === 'about:blank' || !url.includes('127.0.0.1')) {
    await page.goto('/');
  }

  // Wait for the app to load
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});

  const dashboardHeader = page
    .locator('.dashboard .dashboard-header h1, header.dashboard-header h1')
    .first();
  const tryWithoutBtn = page.getByTestId('try-without-account-btn');
  const todayPage = page.getByTestId('today-page');

  await waitForAppEntryPoint(dashboardHeader, tryWithoutBtn, todayPage);
  await waitForSplashToStopBlocking(page);

  // The install prompt is a full-screen overlay and must be dismissed before
  // interacting with navigation controls (including the Garage button).
  const installPrompt = page.locator('.install-prompt-overlay');
  if (await installPrompt.isVisible()) {
    const closeBtn = installPrompt.locator('button.close-btn');
    await base.expect(closeBtn).toBeVisible({ timeout: 15000 });
    await closeBtn.click();
    await base.expect(installPrompt).toBeHidden({ timeout: 15000 });
  }

  // Returning users land on "Today"; switch to the Garage (vehicle dashboard).
  if (await todayPage.isVisible()) {
    await page.getByTestId('dashboard-btn').filter({ visible: true }).first().click();
  }

  // Handle landing page if it appears (only if we're not signed in)
  if (await tryWithoutBtn.isVisible()) {
    await base.expect(tryWithoutBtn).toBeEnabled({ timeout: 15000 });
    await tryWithoutBtn.click({ timeout: 15000 });
    await base.expect(dashboardHeader).toBeVisible({ timeout: 30000 });
    await waitForSplashToStopBlocking(page);
  }


  // Verify we are on dashboard
  await base.expect(dashboardHeader).toBeVisible({ timeout: 15000 });
  await base.expect(dashboardHeader).toContainText('Maintenance Tracker');
}

export { expect } from '@playwright/test';
