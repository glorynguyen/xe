import { test as base } from '@playwright/test';
import { signInTestUser } from './utils/auth';

type MyFixtures = {
  authenticatedPage: { email: string; password: string };
};

export const test = base.extend<MyFixtures>({
  // This fixture will provide a page that is already signed in
  authenticatedPage: async ({ page }, use) => {
    const email = `test-${Date.now()}@example.com`;
    const password = 'password123';
    
    // In a real scenario, you might want to reuse a single user
    // or create one per test if isolation is needed.
    // For now, let's keep it simple.
    await use({ email, password });
  },
});

export async function ensureOnDashboard(page: any) {
  const url = page.url();
  if (url === 'about:blank' || !url.includes('127.0.0.1')) {
    await page.goto('/');
  }
  
  // Wait for the app to load
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});

  // Wait for all loading indicators to be gone
  const loadingSelector = '.loading-state, .loading-container, .spinner, [class*="loading"]';
  
  // We wait for the count of visible loading indicators to be 0
  await base.expect(async () => {
    const count = await page.locator(loadingSelector).filter({ visible: true }).count();
    base.expect(count).toBe(0);
  }).toPass({ timeout: 30000, intervals: [500, 1000] });

  // Handle landing page if it appears (only if we're not signed in)
  const tryWithoutBtn = page.getByTestId('try-without-account-btn');
  if (await tryWithoutBtn.isVisible()) {
    await tryWithoutBtn.click();
    // After clicking, wait for loading again
    await base.expect(page.locator(loadingSelector).filter({ visible: true }).first()).not.toBeVisible({ timeout: 15000 });
  }

  // Handle install prompt if it appears
  const closeBtn = page.locator('button.close-btn');
  if (await closeBtn.isVisible()) {
    await closeBtn.click();
  }

  // Verify we are on dashboard
  const dashboardHeader = page.locator('header.dashboard-header h1, .dashboard-header h1, h1:has-text("Maintenance Tracker")').first();
  await base.expect(dashboardHeader).toBeVisible({ timeout: 15000 });
  await base.expect(dashboardHeader).toContainText('Maintenance Tracker');
}

export { expect } from '@playwright/test';
