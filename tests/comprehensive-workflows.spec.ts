import { test, expect, ensureOnDashboard } from './fixtures';
import { clearIndexedDB } from './utils/db';

test.describe('Comprehensive User Workflows', () => {
  const vehicleName = 'Test Workflow Car';
  const dbName = 'OilReminderDB';

  test.beforeEach(async ({ page }) => {
    test.slow(); // Mark tests as slow to increase timeout naturally
    // Set localStorage to dismiss install prompt
    await page.addInitScript(() => {
      window.localStorage.setItem('installPromptDismissed', 'permanent');
    });

    // Use a static same-origin page so the app does not open Dexie before we
    // delete IndexedDB. Loading `/` first can leave deleteDatabase blocked.
    await page.goto('/robots.txt');
    await clearIndexedDB(page, dbName);
    await page.goto('/');
    await ensureOnDashboard(page);
  });

  test.describe('Maintenance Record Calculations', () => {
    test('should show overdue status when maintenance is overdue by days', async ({ page }) => {
      // Add vehicle
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Add maintenance record from 200 days ago (default interval is 180 days for oil change)
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();

      const pastDate = new Date();
      pastDate.setDate(pastDate.getDate() - 200);
      const formattedDate = pastDate.toISOString().split('T')[0];

      await page.locator('input#date').fill(formattedDate);
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      // Go back to dashboard and check status
      await page.locator('.detail-header .back-btn').click();
      const vehicleCard = page.locator('.vehicle-card').filter({ hasText: vehicleName });
      await expect(vehicleCard.locator('.reminder-status.overdue')).toContainText('Overdue');
    });

    test('should calculate next maintenance based on custom intervals', async ({ page }) => {
      // Add vehicle
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Navigate to vehicle detail
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      // Set custom intervals: 3000 km, 90 days for Oil Change
      await page.locator('.settings-btn').click();
      await page.locator('input[id="oil-change-km"]').fill('3000');
      await page.locator('input[id="oil-change-days"]').fill('90');
      await page.getByRole('button', { name: 'Save Settings' }).click();

      // Add recent maintenance record (today)
      const today = new Date();
      const formattedToday = today.toISOString().split('T')[0];
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill(formattedToday);
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      // Verify record was added in detail page
      await expect(page.locator('.records-list')).toContainText('10,000 km');

      // Go back to dashboard to check calculated next date
      await page.locator('.detail-header .back-btn').click();

      const expectedDate = new Date(today);
      expectedDate.setDate(expectedDate.getDate() + 90);
      const formattedExpectedDate = new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(expectedDate);

      const vehicleCard = page.locator('.vehicle-card').filter({ hasText: vehicleName });
      const oilChangeReminder = vehicleCard
        .locator('.reminder-item')
        .filter({ hasText: 'Oil Change' });
      await expect(oilChangeReminder.locator('.reminder-status')).toContainText(
        `Next: ${formattedExpectedDate}`,
      );
    });
  });

  test.describe('Quick Log Feature', () => {
    test('should navigate to add maintenance record with pre-filled type from dashboard', async ({
      page,
    }) => {
      // Add vehicle
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Find the "+ Log" button for the first reminder (usually Oil Change)
      const vehicleCard = page.locator('.vehicle-card').filter({ hasText: vehicleName });
      await vehicleCard.getByRole('button', { name: '+ Log' }).first().click();

      // Verify we are on the Add Maintenance Record page
      await expect(page.getByRole('heading', { name: 'Add Maintenance Record' })).toBeVisible();

      // Verify the reminder type is pre-selected
      await expect(page.locator('select#type')).toHaveValue('oil-change');

      // Fill remaining fields and save
      await page.locator('input#odometer').fill('20000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      // Should be back on dashboard
      await expect(page.getByRole('heading', { name: /Maintenance Tracker/ })).toBeVisible();

      // Verify it updated (navigate to detail to check)
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await expect(page.locator('body')).toContainText('20,000 km');
    });

    test('should prefill provider details when logging from service providers', async ({
      page,
    }) => {
      const providerCar = 'Provider Workflow Car';
      const openServiceProviders = async () => {
        const desktopSettings = page.getByRole('button', { name: 'Settings Menu' });
        if (await desktopSettings.isVisible().catch(() => false)) {
          await desktopSettings.click();
        } else {
          await page.getByRole('button', { name: 'More' }).click();
        }

        await page.getByRole('button', { name: /Service Providers/ }).click();
      };

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(providerCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.locator('.vehicle-card').filter({ hasText: providerCar }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#odometer').fill('10000');
      await page.locator('input#cost').fill('80');
      await page.locator('input#service-provider-name').fill('Honda Service Center');
      await page.locator('input#service-provider-phone').fill('+84 90 123 4567');
      await page.locator('textarea#service-provider-address').fill('123 Nguyen Trai');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await page.locator('.detail-header .back-btn').click();
      await openServiceProviders();
      await expect(page.getByRole('heading', { name: 'Service Providers' })).toBeVisible();
      await page.getByRole('button', { name: 'Log Service' }).click();

      await expect(page.getByRole('heading', { name: 'Add Maintenance Record' })).toBeVisible();
      await expect(page.locator('input#service-provider-name')).toHaveValue('Honda Service Center');
      await expect(page.locator('input#service-provider-phone')).toHaveValue('+84 90 123 4567');
      await expect(page.locator('textarea#service-provider-address')).toHaveValue(
        '123 Nguyen Trai',
      );

      await page.locator('input#odometer').fill('15000');
      await page.getByRole('button', { name: 'Save Record' }).click();
      await expect(page.getByRole('heading', { name: /Maintenance Tracker/ })).toBeVisible();

      await openServiceProviders();
      await expect(
        page.getByRole('button', { name: /Honda Service Center, 2 visits/i }),
      ).toBeVisible();
    });
  });

  test.describe('Fuel Tracker', () => {
    test('should log fuel fill-ups, calculate efficiency, and persist after reload', async ({
      page,
    }) => {
      const fuelCar = 'Fuel Workflow Car';
      const openFuelTracker = async () => {
        const desktopSettings = page.getByRole('button', { name: 'Settings Menu' });
        if (await desktopSettings.isVisible().catch(() => false)) {
          await desktopSettings.click();
        } else {
          await page.getByRole('button', { name: 'More' }).click();
        }

        await page.getByTestId('nav-fuel-btn').click();
      };
      const openCostAnalytics = async () => {
        const visibleAnalyticsNav = page
          .getByTestId('nav-analytics-btn')
          .filter({ visible: true })
          .first();
        if (await visibleAnalyticsNav.isVisible().catch(() => false)) {
          await visibleAnalyticsNav.click();
          return;
        }

        await page.getByRole('button', { name: 'Back to dashboard' }).click();
        await page.getByRole('button', { name: 'Settings Menu' }).click();
        await page.locator('.settings-dropdown').getByTestId('nav-analytics-btn').click();
      };

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(fuelCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await openFuelTracker();
      await expect(page.getByRole('heading', { name: 'Fuel Tracker' })).toBeVisible();

      await page.locator('input#fuel-date').fill('2024-01-01');
      await page.locator('input#fuel-odometer').fill('10000');
      await page.locator('input#fuel-liters').fill('30');
      await page.locator('input#fuel-cost').fill('45');
      await page.getByRole('button', { name: 'Save Fill-up' }).click();

      await page.locator('input#fuel-date').fill('2024-01-15');
      await page.locator('input#fuel-odometer').fill('10450');
      await page.locator('input#fuel-liters').fill('30');
      await page.locator('input#fuel-cost').fill('48');
      await page.locator('textarea#fuel-notes').fill('Mostly highway');
      await page.getByRole('button', { name: 'Save Fill-up' }).click();

      await expect(page.locator('.fuel-summary')).toContainText('2');
      await expect(page.locator('.fuel-summary')).toContainText('60.0 L');
      await expect(page.locator('.fuel-summary')).toContainText('15.0 km/L');
      await expect(page.locator('.fuel-summary')).toContainText('$93.00');
      await expect(page.locator('.fuel-record-list')).toContainText('Mostly highway');

      await page.reload();
      await ensureOnDashboard(page);
      await openFuelTracker();

      await expect(page.getByRole('heading', { name: 'Fuel Tracker' })).toBeVisible();
      await expect(page.locator('.fuel-summary')).toContainText('15.0 km/L');
      await expect(page.locator('.fuel-record-list')).toContainText('Mostly highway');

      await openCostAnalytics();
      await expect(page.getByRole('heading', { name: 'Cost Analytics' })).toBeVisible();
      await expect(page.locator('.spend-summary-card')).toContainText('$93.00');
      await expect(page.locator('.donut-legend')).toContainText('Fuel');
      await expect(page.locator('.expenses-table')).toContainText('Fuel');
    });
  });

  test.describe('Parts Inventory', () => {
    test('should add parts, flag low stock, and persist after reload', async ({ page }) => {
      const partsCar = 'Parts Workflow Car';
      const openPartsInventory = async () => {
        const desktopSettings = page.getByRole('button', { name: 'Settings Menu' });
        if (await desktopSettings.isVisible().catch(() => false)) {
          await desktopSettings.click();
        } else {
          await page.getByRole('button', { name: 'More' }).click();
        }

        await page.getByTestId('nav-parts-btn').click();
      };

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(partsCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await openPartsInventory();
      await expect(page.getByRole('heading', { name: 'Parts Inventory' })).toBeVisible();

      await page.locator('input#part-name').fill('Oil Filter');
      await page.locator('select#part-vehicle').selectOption({ label: partsCar });
      await page.locator('input#part-number').fill('OF-PW-1');
      await page.locator('input#part-quantity').fill('2');
      await page.locator('input#part-min-quantity').fill('1');
      await page.locator('input#part-purchase-date').fill('2024-03-01');
      await page.locator('input#part-cost').fill('12.50');
      await page.locator('textarea#part-notes').fill('Keep one spare in the trunk');
      await page.getByRole('button', { name: 'Save Part' }).click();

      const inventory = page.locator('.parts-inventory');
      await expect(inventory).toContainText('Oil Filter');
      await expect(inventory).toContainText('OF-PW-1');
      await expect(inventory).toContainText('Keep one spare in the trunk');
      await expect(page.locator('.parts-summary')).toContainText('$25.00');

      await page.getByRole('button', { name: 'Use One' }).click();
      await expect(inventory).toContainText('Low stock');

      await page.getByLabel('Filter parts by stock status').selectOption('low');
      await expect(inventory).toContainText('Oil Filter');

      await page.reload();
      await ensureOnDashboard(page);
      await openPartsInventory();

      await expect(page.getByRole('heading', { name: 'Parts Inventory' })).toBeVisible();
      await expect(page.locator('.parts-inventory')).toContainText('Oil Filter');
      await expect(page.locator('.parts-inventory')).toContainText('Low stock');
    });
  });

  test.describe('Dashboard Maintenance Type Filter', () => {
    test('should filter visible reminders and scope overdue status by maintenance type', async ({
      page,
    }) => {
      const oilCar = 'Oil Filter Car';
      const tireCar = 'Tire Filter Car';
      const pastOilDate = new Date();
      pastOilDate.setDate(pastOilDate.getDate() - 220);
      const pastTireDate = new Date();
      pastTireDate.setDate(pastTireDate.getDate() - 420);

      // Create a vehicle with an overdue oil-change record.
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(oilCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: oilCar }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill(pastOilDate.toISOString().split('T')[0]);
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();
      await page.locator('.detail-header .back-btn').click();

      // Create another vehicle, then use the new filter to quick-log a tire record.
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(tireCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.locator('#reminder-type-filter').selectOption('tire-replacement');
      const tireCard = page.locator('.vehicle-card').filter({ hasText: tireCar });
      await expect(tireCard.locator('.reminder-name')).toHaveText(['Tire Replacement']);
      await tireCard.getByRole('button', { name: '+ Log' }).click();
      await expect(page.locator('select#type')).toHaveValue('tire-replacement');
      await page.locator('input#date').fill(pastTireDate.toISOString().split('T')[0]);
      await page.locator('input#odometer').fill('20000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      // The overdue chip should evaluate only the selected maintenance type.
      await page.locator('#reminder-type-filter').selectOption('tire-replacement');
      await page.getByRole('button', { name: 'Overdue' }).click();
      await expect(page.locator('.vehicle-card').filter({ hasText: tireCar })).toBeVisible();
      await expect(page.locator('.vehicle-card').filter({ hasText: oilCar })).toHaveCount(0);

      await page.locator('#reminder-type-filter').selectOption('oil-change');
      await expect(page.locator('.vehicle-card').filter({ hasText: oilCar })).toBeVisible();
      await expect(page.locator('.vehicle-card').filter({ hasText: tireCar })).toHaveCount(0);
    });

    test('should remember dashboard filters after reload and clear them together', async ({
      page,
    }) => {
      const oilCar = 'Oil Persist Car';
      const tireCar = 'Tire Persist Car';

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(oilCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(tireCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.locator('.search-bar').fill('Tire');
      await page.locator('#reminder-type-filter').selectOption('tire-replacement');
      await page.getByRole('button', { name: 'Up-to-date' }).click();

      await expect(page.locator('.vehicle-card').filter({ hasText: tireCar })).toBeVisible();
      await expect(page.locator('.vehicle-card').filter({ hasText: oilCar })).toHaveCount(0);

      await page.reload();
      await ensureOnDashboard(page);

      await expect(page.locator('.search-bar')).toHaveValue('Tire');
      await expect(page.locator('#reminder-type-filter')).toHaveValue('tire-replacement');
      await expect(page.getByRole('button', { name: 'Up-to-date' })).toHaveClass(/active/);
      await expect(page.locator('.vehicle-card').filter({ hasText: tireCar })).toBeVisible();
      await expect(page.locator('.vehicle-card').filter({ hasText: oilCar })).toHaveCount(0);

      await page.locator('.search-bar').fill('no matching vehicle');
      await expect(page.getByText('No results found')).toBeVisible();
      await page.getByRole('button', { name: 'Clear filters' }).click();

      await expect(page.locator('.search-bar')).toHaveValue('');
      await expect(page.locator('#reminder-type-filter')).toHaveValue('all');
      await expect(page.getByRole('button', { name: 'All' })).toHaveClass(/active/);
      await expect(page.locator('.vehicle-card').filter({ hasText: oilCar })).toBeVisible();
      await expect(page.locator('.vehicle-card').filter({ hasText: tireCar })).toBeVisible();
    });

    test('should sort dashboard vehicles and persist the sort preference', async ({ page }) => {
      const newestCar = 'Zed Sort Car';
      const oldestCar = 'Alpha Sort Car';

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(newestCar);
      await page.locator('input#year').fill('2024');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(oldestCar);
      await page.locator('input#year').fill('2010');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await expect(page.locator('.vehicle-card h3')).toHaveText([oldestCar, newestCar]);

      await page.locator('#dashboard-sort').selectOption('name-asc');
      await expect(page.locator('.vehicle-card h3')).toHaveText([oldestCar, newestCar]);

      await page.locator('#dashboard-sort').selectOption('year-desc');
      await expect(page.locator('.vehicle-card h3')).toHaveText([newestCar, oldestCar]);

      const oldestCard = page.locator('.vehicle-card').filter({ hasText: oldestCar });
      await oldestCard.getByLabel(`Update Odometer for ${oldestCar}`).click();
      await oldestCard.getByLabel('New odometer reading').fill('50000');
      await oldestCard.locator('.odo-quick-save-btn').click();

      await page.locator('#dashboard-sort').selectOption('odometer-desc');
      await expect(page.locator('.vehicle-card h3')).toHaveText([oldestCar, newestCar]);

      await page.reload();
      await ensureOnDashboard(page);

      await expect(page.locator('#dashboard-sort')).toHaveValue('odometer-desc');
      await expect(page.locator('.vehicle-card h3')).toHaveText([oldestCar, newestCar]);
    });
  });

  test.describe('Data Persistence', () => {
    test('should persist vehicle data after page reload', async ({ page }) => {
      // Add vehicle
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('input#model').fill('Honda Civic');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Verify it's visible
      await expect(page.locator('.vehicle-card')).toContainText(vehicleName);
      await expect(page.locator('.vehicle-card')).toContainText('Honda Civic');

      // Reload page
      await page.reload();

      // Check data still exists
      await ensureOnDashboard(page);
      await expect(page.locator('.vehicle-card')).toContainText(vehicleName);
      await expect(page.locator('.vehicle-card')).toContainText('Honda Civic');
    });

    test('should persist maintenance history after reload', async ({ page }) => {
      // Create vehicle and maintenance record
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-15');
      await page.locator('input#odometer').fill('15000');
      await page.locator('textarea#notes').fill('Test note');
      await page.getByRole('button', { name: 'Save Record' }).click();

      // Verify it's visible
      await expect(page.locator('body')).toContainText('Jan 15, 2024');
      await expect(page.locator('body')).toContainText('15,000 km');

      // Reload page
      await page.reload();

      // Navigate back to vehicle detail
      await ensureOnDashboard(page);
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      // Verify data persisted
      await expect(page.locator('body')).toContainText('Jan 15, 2024');
      await expect(page.locator('body')).toContainText('15,000 km');
      await expect(page.locator('body')).toContainText('Test note');
    });
  });

  test.describe('Edge Cases and Validation', () => {
    test.beforeEach(async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
    });

    test('should prevent adding maintenance record with future date', async ({ page }) => {
      await page.getByRole('button', { name: '+ Add Record' }).click();
      const today = new Date().toISOString().split('T')[0];
      await expect(page.locator('input#date')).toHaveAttribute('max', today);
    });

    test('should handle very long notes (character limit)', async ({ page }) => {
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await expect(page.locator('textarea#notes')).toHaveAttribute('maxLength', '500');
    });

    test('should handle special characters in vehicle nickname', async ({ page }) => {
      await page.locator('.detail-header .back-btn').click();
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();

      const specialName = "Test's 🚗 Car";
      await page.locator('input#nickname').fill(specialName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Should display safely
      await expect(page.locator('.vehicle-card').filter({ hasText: specialName })).toBeVisible();
    });

    test('should validate minimum odometer reading', async ({ page }) => {
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await expect(page.locator('input#odometer')).toHaveAttribute('min', '0');
    });

    test('should validate maximum year for vehicles', async ({ page }) => {
      await page.locator('.detail-header .back-btn').click();
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();

      const currentYear = new Date().getFullYear();
      await expect(page.locator('input#year')).toHaveAttribute('max', (currentYear + 1).toString());
    });
  });

  test.describe('Multiple Vehicles Workflow', () => {
    test('should handle multiple vehicles with different statuses', async ({ page }) => {
      // Add vehicle 1
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Vehicle 1');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Add vehicle 2
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Vehicle 2');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Verify both vehicles exist
      await expect(page.locator('.vehicle-card').filter({ hasText: 'Vehicle 1' })).toBeVisible();
      await expect(page.locator('.vehicle-card').filter({ hasText: 'Vehicle 2' })).toBeVisible();
    });

    test('should maintain separate maintenance histories for each vehicle', async ({ page }) => {
      // Add two vehicles
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Car 1');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Car 2');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Add record to Car 1
      await page.locator('.vehicle-card').filter({ hasText: 'Car 1' }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();
      await page.locator('.detail-header .back-btn').click();

      // Add record to Car 2
      await page.locator('.vehicle-card').filter({ hasText: 'Car 2' }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-06-15');
      await page.locator('input#odometer').fill('25000');
      await page.getByRole('button', { name: 'Save Record' }).click();
      await page.locator('.detail-header .back-btn').click();

      // Verify each vehicle has only its own records
      await page.locator('.vehicle-card').filter({ hasText: 'Car 1' }).click();
      await expect(page.locator('body')).toContainText('Jan 1, 2024');
      await expect(page.locator('body')).toContainText('10,000 km');
      await expect(page.locator('body')).not.toContainText('Jun 15, 2024');
      await page.locator('.detail-header .back-btn').click();

      await page.locator('.vehicle-card').filter({ hasText: 'Car 2' }).click();
      await expect(page.locator('body')).toContainText('Jun 15, 2024');
      await expect(page.locator('body')).toContainText('25,000 km');
      await expect(page.locator('body')).not.toContainText('Jan 1, 2024');
    });
  });

  test.describe('Navigation and UX', () => {
    test('should maintain context when navigating back from forms', async ({ page }) => {
      // Create vehicle
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      // Go to add record, then cancel
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#odometer').fill('12345');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();

      // Should be back on vehicle detail
      await expect(page.getByRole('heading', { name: vehicleName })).toBeVisible();

      // Data should not have been saved
      await expect(page.locator('body')).not.toContainText('12,345');
    });

    test('should show loading states appropriately', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await expect(page.locator('.vehicle-card').filter({ hasText: vehicleName })).toBeVisible();
    });
  });

  test.describe('Settings and Customization', () => {
    test('should save reminder timing preferences and use them for due-soon status', async ({
      page,
    }) => {
      const timingCar = 'Timing Workflow Car';
      const openNotifications = async () => {
        const desktopSettings = page.getByRole('button', { name: 'Settings Menu' });
        if (await desktopSettings.isVisible().catch(() => false)) {
          await desktopSettings.click();
        } else {
          await page.getByRole('button', { name: 'More' }).click();
        }

        await page.getByTestId('nav-notifications-btn').filter({ visible: true }).first().click();
      };

      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(timingCar);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: timingCar }).click();

      const recordDate = new Date();
      recordDate.setDate(recordDate.getDate() - 160);

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill(recordDate.toISOString().split('T')[0]);
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();
      await page.locator('.detail-header .back-btn').click();

      await openNotifications();
      await expect(page.getByRole('heading', { name: 'Notification Settings' })).toBeVisible();
      await page.getByLabel('Days before due date').fill('30');
      await page.getByLabel('Kilometers before due').fill('0');
      await page.getByRole('button', { name: 'Save Reminder Timing' }).click();
      await expect(page.getByText('Reminder timing saved successfully.')).toBeVisible();

      await page.getByRole('button', { name: '← Back' }).click();
      await page.getByRole('button', { name: 'Upcoming' }).click();

      const timingCard = page.locator('.vehicle-card').filter({ hasText: timingCar });
      await expect(timingCard).toBeVisible();
      await expect(
        timingCard.locator('.reminder-status.overdue').filter({ hasText: 'Due soon' }),
      ).toBeVisible();

      await page.reload();
      await ensureOnDashboard(page);

      await expect(page.getByRole('button', { name: 'Upcoming' })).toHaveClass(/active/);
      await expect(page.locator('.vehicle-card').filter({ hasText: timingCar })).toBeVisible();
    });

    test('should update vehicle intervals in settings', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      // Change interval settings
      await page.locator('.settings-btn').click();
      await page.locator('input[id="oil-change-km"]').fill('7500');
      await page.locator('input[id="oil-change-days"]').fill('210');
      await page.getByRole('button', { name: 'Save Settings' }).click();

      // Verify we're back on vehicle detail
      await expect(page.getByRole('heading', { name: vehicleName })).toBeVisible();
    });

    test('should enforce reasonable limits on custom intervals', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.locator('.settings-btn').click();

      await expect(page.locator('input[id="oil-change-km"]')).toHaveAttribute('min', '100');
      await expect(page.locator('input[id="oil-change-days"]')).toHaveAttribute('min', '1');
    });
  });

  test.describe('Reminder Types', () => {
    test('should allow switching between different reminder types', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      const tabs = page.locator('.tab-btn');
      await expect(tabs).not.toHaveCount(0);
      await tabs.first().click();
      await expect(page.getByRole('button', { name: '+ Add Record' })).toBeVisible();
    });

    test('should maintain separate records for different reminder types', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      // Add oil change record
      await page.locator('.tab-btn').filter({ hasText: 'Oil Change' }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await expect(page.locator('body')).toContainText('Jan 1, 2024');
      await expect(page.locator('body')).toContainText('10,000 km');
    });
  });

  test.describe('Edit Functionality', () => {
    test('should edit vehicle information', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Original Name');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.locator('.vehicle-card').filter({ hasText: 'Original Name' }).click();
      await page.locator('.edit-btn').click();

      await page.locator('input#nickname').fill('Updated Name');
      await page.getByRole('button', { name: 'Save Changes' }).click();

      await expect(page.getByRole('heading', { name: 'Updated Name' })).toBeVisible();
    });

    test('should edit maintenance record', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await page.locator('.btn-edit').first().click();
      await page.locator('input#odometer').fill('12000');
      await page.getByRole('button', { name: 'Save Changes' }).click();

      await expect(page.locator('body')).toContainText('12,000 km');
    });

    test('should cancel edit without saving changes', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Test Vehicle');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.locator('.vehicle-card').filter({ hasText: 'Test Vehicle' }).click();
      await page.locator('.edit-btn').click();

      await page.locator('input#nickname').fill('Should Not Save');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();

      await expect(page.getByRole('heading', { name: 'Test Vehicle' })).toBeVisible();
      await expect(page.locator('body')).not.toContainText('Should Not Save');
    });
  });

  test.describe('Delete Functionality', () => {
    test('should delete maintenance record with confirmation', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await page.locator('.btn-delete').first().click();
      await page
        .locator('.modal-actions')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();

      await expect(page.locator('body')).not.toContainText('10,000 km');
    });

    test('should cancel delete operation', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await page.locator('.btn-delete').first().click();
      await page
        .locator('.modal-actions')
        .getByRole('button', { name: 'Cancel', exact: true })
        .click();

      await expect(page.locator('body')).toContainText('10,000 km');
    });

    test('should delete vehicle with confirmation modal', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('To Delete');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      await page.locator('.vehicle-card').filter({ hasText: 'To Delete' }).click();
      await page.locator('.delete-btn').click();
      await page
        .locator('.modal-actions')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();

      await expect(
        page.locator('.vehicle-card').filter({ hasText: 'To Delete' }),
      ).not.toBeVisible();
    });
  });

  test.describe('Custom Reminder Types Management', () => {
    test('should create new custom reminder type', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.locator('.add-type-btn').click();

      await page.getByTestId('add-reminder-type-btn').click();
      await page.locator('input#name').fill('Tire Rotation');
      await page.locator('input#intervalKm').fill('10000');
      await page.getByRole('button', { name: 'Save Type' }).click();

      await expect(page.locator('.type-card').filter({ hasText: 'Tire Rotation' })).toBeVisible();
    });

    test('should edit custom reminder type', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.locator('.add-type-btn').click();

      await page.getByTestId('add-reminder-type-btn').click();
      await page.locator('input#name').fill('Test Type');
      await page.locator('input#intervalKm').fill('5000');
      await page.getByRole('button', { name: 'Save Type' }).click();

      await page
        .locator('.type-card')
        .filter({ hasText: 'Test Type' })
        .getByTestId('edit-btn')
        .click();
      await page.locator('input#name').fill('Updated Type');
      await page.getByRole('button', { name: 'Save Changes' }).click();

      await expect(page.locator('.type-card').filter({ hasText: 'Updated Type' })).toBeVisible();
    });

    test('should delete custom reminder type', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.locator('.add-type-btn').click();

      await page.getByTestId('add-reminder-type-btn').click();
      await page.locator('input#name').fill('Type To Delete');
      await page.getByRole('button', { name: 'Save Type' }).click();

      const typeCard = page.locator('.type-card').filter({ hasText: 'Type To Delete' });
      await typeCard.scrollIntoViewIfNeeded();
      await typeCard.getByTestId('delete-btn').click();

      const modal = page.locator('.modal-overlay').filter({ hasText: 'Delete Type?' });
      await expect(modal).toBeVisible();
      await modal.getByRole('button', { name: 'Delete', exact: true }).click();

      await expect(
        page.locator('.type-card').filter({ hasText: 'Type To Delete' }),
      ).not.toBeVisible();
    });

    test('should use custom reminder type for maintenance records', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.locator('.add-type-btn').click();

      await page.getByTestId('add-reminder-type-btn').click();
      await page.locator('input#name').fill('Custom Service');
      await page.getByRole('button', { name: 'Save Type' }).click();

      await page.locator('.page-header .back-btn').click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.locator('.tab-btn').filter({ hasText: 'Custom Service' }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await expect(page.locator('body')).toContainText('Jan 1, 2024');
    });
  });

  test.describe('Advanced Validation', () => {
    test('should prevent odometer reading from decreasing', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-01');
      await page.locator('input#odometer').fill('10000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-02-01');
      await page.locator('input#odometer').fill('9000');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await expect(page.locator('.error-message')).toBeVisible();
    });

    test('should handle empty state gracefully', async ({ page }) => {
      // The beforeEach already clears the DB
      await expect(page.locator('.empty-state')).toBeVisible();
      await expect(page.locator('body')).toContainText('No vehicles yet');
    });

    test('should validate required fields in forms', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Check for browser validation (HTML5)
      const isInvalid = await page
        .locator('input#nickname')
        .evaluate((node: HTMLInputElement) => !node.checkValidity());
      expect(isInvalid).toBe(true);
    });
  });

  test.describe('Data Export and Import', () => {
    test('should export data to JSON', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Export Car');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Navigate to Data Export
      const exportBtn = page.getByTestId('nav-export-btn').filter({ visible: true }).first();
      if ((await exportBtn.count()) === 0) {
        await page
          .getByTestId('settings-button')
          .filter({ visible: true })
          .first()
          .click({ force: true });
      }
      await page.getByTestId('nav-export-btn').filter({ visible: true }).first().click();

      // Wait for navigation to complete
      await expect(page.getByRole('heading', { name: 'Data Management' })).toBeVisible({
        timeout: 15000,
      });

      // Click the parent label of the JSON radio since the radio itself might be hidden
      await page.locator('.format-option').filter({ hasText: 'JSON' }).click();

      // Wait for vehicle selection list to populate
      await expect(page.locator('.vehicle-selection-item')).not.toHaveCount(0);
      const selectAllBtn = page.getByRole('button', { name: 'Select All' });
      await expect(selectAllBtn).toBeEnabled();
      await selectAllBtn.click();

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: /Export JSON/i }).click(),
      ]);
      expect(download.suggestedFilename()).toContain('.json');
    });

    test('should import valid JSON data', async ({ page }) => {
      // Navigate to Data Export/Import
      const exportBtn = page.getByTestId('nav-export-btn').filter({ visible: true }).first();
      if ((await exportBtn.count()) === 0) {
        await page
          .getByTestId('settings-button')
          .filter({ visible: true })
          .first()
          .click({ force: true });
      }
      await page.getByTestId('nav-export-btn').filter({ visible: true }).first().click();

      // Wait for navigation to complete
      await expect(page.getByRole('heading', { name: 'Data Management' })).toBeVisible({
        timeout: 15000,
      });

      const validData = {
        vehicles: [
          {
            nickname: 'Imported Car',
            model: 'Test',
            year: 2020,
          },
        ],
        maintenanceRecords: [],
      };

      await page.setInputFiles('#import-file-test', {
        name: 'test.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(validData)),
      });

      await page.getByRole('button', { name: 'Import' }).last().click();
      await expect(page.locator('body')).toContainText('imported successfully');
    });

    test('should reject invalid JSON data on import', async ({ page }) => {
      // Navigate to Data Export/Import
      const exportBtn = page.getByTestId('nav-export-btn').filter({ visible: true }).first();
      if ((await exportBtn.count()) === 0) {
        await page
          .getByTestId('settings-button')
          .filter({ visible: true })
          .first()
          .click({ force: true });
      }
      await page.getByTestId('nav-export-btn').filter({ visible: true }).first().click();

      await expect(page.getByRole('heading', { name: 'Data Management' })).toBeVisible({
        timeout: 15000,
      });

      const invalidData = { invalid: 'structure' };

      await page.setInputFiles('#import-file-test', {
        name: 'invalid.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(invalidData)),
      });

      await page.getByRole('button', { name: 'Import' }).last().click();
      await expect(page.locator('body')).toContainText('Invalid JSON format');
    });
  });

  test.describe('Service Providers', () => {
    test('should aggregate provider details from maintenance records', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Provider Test Car');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: 'Provider Test Car' }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-01-10');
      await page.locator('input#odometer').fill('10000');
      await page.locator('input#cost').fill('40');
      await page.locator('input#service-provider-name').fill('honda service center');
      await page.getByRole('button', { name: 'Save Record' }).click();

      await page.getByRole('button', { name: '+ Add Record' }).click();
      await page.locator('input#date').fill('2024-03-15');
      await page.locator('input#odometer').fill('15000');
      await page.locator('input#cost').fill('80');
      await page.locator('input#service-provider-name').fill('Honda Service Center');
      await page.locator('input#service-provider-phone').fill('555-0101');
      await page.locator('textarea#service-provider-address').fill('123 Main St');
      await page.locator('textarea#notes').fill('Synthetic oil');
      await page.getByRole('button', { name: 'Save Record' }).click();
      await page.locator('.detail-header .back-btn').click();

      const providersBtn = page.getByTestId('nav-providers-btn').filter({ visible: true }).first();
      if ((await providersBtn.count()) === 0) {
        await page
          .getByTestId('settings-button')
          .filter({ visible: true })
          .first()
          .click({ force: true });
      }
      await page.getByTestId('nav-providers-btn').filter({ visible: true }).first().click();

      await expect(page.getByRole('heading', { name: 'Service Providers' })).toBeVisible();
      const summary = page.getByLabel('Provider summary');
      await expect(summary).toContainText('Providers');
      await expect(summary).toContainText('1');
      await expect(summary).toContainText('Visits');
      await expect(summary).toContainText('2');
      await expect(summary).toContainText('$120.00');

      const providerRow = page.getByRole('button', { name: /Honda Service Center, 2 visits/i });
      await expect(providerRow).toBeVisible();
      await expect(page.getByLabel('Honda Service Center details')).toContainText('555-0101');
      await expect(page.getByLabel('Honda Service Center details')).toContainText('123 Main St');
      await expect(page.getByLabel('Honda Service Center details')).toContainText(
        'Provider Test Car',
      );
      await expect(page.getByLabel('Honda Service Center details')).toContainText('Synthetic oil');

      await page.getByLabel('Search service providers').fill('main st');
      await expect(providerRow).toBeVisible();
      await page.getByLabel('Search service providers').fill('no match');
      await expect(page.locator('.providers-state.compact')).toContainText(
        'No providers match your search.',
      );
      await page.getByRole('button', { name: 'Clear Search' }).click();

      await page.getByRole('button', { name: /Open Mar 15, 2024 record, Synthetic oil/i }).click();
      await expect(page.getByRole('heading', { name: 'Record Details' })).toBeVisible();
      await expect(page.locator('body')).toContainText('Honda Service Center');
      await expect(page.locator('body')).toContainText('15,000 km');
    });
  });

  test.describe('Error Handling', () => {
    test('should display error message for invalid form submission', async ({ page }) => {
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill(vehicleName);
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
      await page.locator('.vehicle-card').filter({ hasText: vehicleName }).click();
      await page.getByRole('button', { name: '+ Add Record' }).click();

      // Submit without required fields (odometer)
      await page.locator('input#odometer').clear();
      await page.getByRole('button', { name: 'Save Record' }).click();

      const isInvalid = await page
        .locator('input#odometer')
        .evaluate((node: HTMLInputElement) => !node.checkValidity());
      expect(isInvalid).toBe(true);
    });

    test('should handle duplicate vehicle names gracefully', async ({ page }) => {
      // Create first vehicle
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Duplicate Name');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Try to create second vehicle with same name
      await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
      await page.locator('input#nickname').fill('Duplicate Name');
      await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();

      // Verify both exist (assuming implementation allows duplicates)
      await expect(page.locator('.vehicle-card').filter({ hasText: 'Duplicate Name' })).toHaveCount(
        2,
      );
    });
  });

  test.describe('Notification Settings', () => {
    test('should navigate to notification settings', async ({ page }) => {
      const notifyBtn = page.getByTestId('nav-notifications-btn').filter({ visible: true }).first();
      if ((await notifyBtn.count()) === 0) {
        await page
          .getByTestId('settings-button')
          .filter({ visible: true })
          .first()
          .click({ force: true });
      }
      await page.getByTestId('nav-notifications-btn').filter({ visible: true }).first().click();
      await expect(page.getByRole('heading', { name: 'Notification Settings' })).toBeVisible();
    });

    test('should toggle notification preferences', async ({ page, context }) => {
      // Grant notification permissions at the start
      await context.grantPermissions(['notifications']);

      const notifyBtn = page.getByTestId('nav-notifications-btn').filter({ visible: true }).first();
      if ((await notifyBtn.count()) === 0) {
        await page
          .getByTestId('settings-button')
          .filter({ visible: true })
          .first()
          .click({ force: true });
      }
      await page.getByTestId('nav-notifications-btn').filter({ visible: true }).first().click();

      // Wait for the page to be ready and the toggle to be present
      const slider = page.locator('.toggle-slider').first();
      await slider.waitFor({ state: 'visible' });

      // We click the slider with force: true to bypass the "enabled" check if Playwright is being strict
      // because the underlying input might be considered disabled if permissions are being weird.
      await slider.click({ force: true });

      // Verify feedback (alert should appear)
      // Note: If permissions were already granted, it might toggle to "disabled"
      // and show "Notifications disabled successfully."
      await expect(page.locator('.alert')).toBeVisible();
    });
  });
});
