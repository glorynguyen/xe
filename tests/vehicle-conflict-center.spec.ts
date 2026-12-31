import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Vehicle Conflict Center stays account-scoped across auth sessions and live Dexie changes', async ({
  page,
}) => {
  const uniqueId = Date.now().toString();
  const password = 'password123';
  const accountA = {
    email: `vehicle-conflict-center-a-${uniqueId}@example.com`,
    password,
  };
  const accountB = {
    email: `vehicle-conflict-center-b-${uniqueId}@example.com`,
    password,
  };
  const [userA, userB] = await Promise.all([
    createTestUser(accountA.email, password),
    createTestUser(accountB.email, password),
  ]);
  if (!userA || !userB) throw new Error('Auth Emulator must create both test accounts');

  await signInTestUser(page, accountA.email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const seeded = await page.evaluate(async ({ uidA, uidB, uniqueId }) => {
    const { default: database, vehiclesTable, syncOutboxTable } = await import(
      /* @vite-ignore */ '/src/services/localDb.ts'
    );
    await database.open();

    // Keep the browser-persistent Dexie fixture isolated for this account pair.
    // This also makes retries deterministic if a prior attempt left local rows behind.
    await database.transaction('rw', vehiclesTable, syncOutboxTable, async () => {
      await vehiclesTable.where('userId').anyOf([uidA, uidB]).delete();
      await syncOutboxTable.where('userId').anyOf([uidA, uidB]).delete();
    });

    const now = new Date();
    const addBlockedVehicleUpdate = async (uid: string, suffix: string) => {
      const localId = await vehiclesTable.add({
        userId: uid,
        nickname: `Conflict ${suffix}`,
        model: 'Test Vehicle',
        createdAt: now,
        updatedAt: now,
      });
      await syncOutboxTable.add({
        operationId: `conflict-center-${uniqueId}-${suffix}`,
        userId: uid,
        entityType: 'vehicle',
        localId: String(localId),
        remoteId: `remote-${suffix}`,
        operationType: 'update',
        payload: { nickname: `Private payload ${suffix}` },
        baseRevision: 4,
        createdAt: now,
        status: 'blocked',
        attemptCount: 2,
        blockedReason: `Blocked reason ${suffix}`,
      });
    };

    await Promise.all([
      addBlockedVehicleUpdate(uidA, 'account-a'),
      addBlockedVehicleUpdate(uidB, 'account-b'),
    ]);

    const pendingLocalId = await vehiclesTable.add({
      userId: uidA,
      nickname: 'Pending Vehicle',
      model: 'Must Not Appear',
      createdAt: now,
      updatedAt: now,
    });
    await syncOutboxTable.add({
      operationId: `conflict-center-${uniqueId}-pending`,
      userId: uidA,
      entityType: 'vehicle',
      localId: String(pendingLocalId),
      remoteId: 'pending-remote',
      operationType: 'update',
      // Keep this as a valid, account-owned Vehicle update intent. Defer its
      // eligibility so the background worker cannot replay it during this
      // read-only Conflict Center assertion.
      payload: { userId: uidA },
      baseRevision: 0,
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: new Date(now.getTime() + 60 * 60 * 1000),
    });

    const maintenanceLocalId = await vehiclesTable.add({
      userId: uidA,
      nickname: 'Wrong Entity Vehicle',
      model: 'Must Not Appear',
      createdAt: now,
      updatedAt: now,
    });
    await syncOutboxTable.add({
      operationId: `conflict-center-${uniqueId}-maintenance`,
      userId: uidA,
      entityType: 'maintenanceRecord',
      localId: String(maintenanceLocalId),
      remoteId: 'maintenance-remote',
      operationType: 'update',
      payload: {},
      createdAt: now,
      status: 'blocked',
      attemptCount: 1,
      blockedReason: 'Wrong entity',
    });

    return { uniqueId };
  }, { uidA: userA.localId, uidB: userB.localId, uniqueId });

  const openConflictCenter = async () => {
    await page.locator('.bottom-nav').getByTestId('settings-button').click();
    await page.getByTestId('nav-vehicle-conflicts-btn').click();
    await expect(page.getByTestId('vehicle-conflict-center')).toBeVisible();
  };

  await openConflictCenter();
  const conflictList = page.locator('.vehicle-conflicts-list');
  await expect(conflictList).toBeVisible();

  // Capture the exact auth identity, qualifying Dexie rows, and rendered cards
  // before the account-isolation assertion so CI failures identify the leaking layer.
  const conflictDiagnostics = await page.evaluate(async () => {
    const [{ auth }, { syncOutboxTable }, { vehiclesTable }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);
    const uid = auth.currentUser?.uid ?? null;
    const blocked = uid
      ? await syncOutboxTable.where('[userId+status]').equals([uid, 'blocked']).toArray()
      : [];
    const qualifying = blocked.filter(
      (operation) => operation.entityType === 'vehicle' && operation.operationType === 'update',
    );
    const vehicles = uid ? await vehiclesTable.where('userId').equals(uid).toArray() : [];
    return {
      authUid: uid,
      qualifyingOperations: qualifying.map(({ operationId, userId, entityType, operationType, status, localId }) => ({
        operationId, userId, entityType, operationType, status, localId,
      })),
      accountVehicleIds: vehicles.map(({ id, nickname }) => ({ id, nickname })),
      renderedCards: Array.from(document.querySelectorAll('.vehicle-conflicts-list article'))
        .map((article) => article.textContent?.trim() ?? ''),
    };
  });
  console.log('[Vehicle Conflict Center diagnostics]', JSON.stringify(conflictDiagnostics));

  await expect(conflictList.getByRole('article')).toHaveCount(1);
  await expect(conflictList.getByRole('heading', { name: 'Conflict account-a' })).toBeVisible();
  await expect(conflictList.getByText('Blocked reason account-a')).toBeVisible();
  // Scope negative assertions to the conflict list: other hidden app-shell content
  // must not be mistaken for an item rendered by this read-only surface.
  await expect(conflictList.getByText('Conflict account-b')).toHaveCount(0);
  await expect(conflictList.getByText('Pending Vehicle')).toHaveCount(0);
  await expect(conflictList.getByText('Wrong Entity Vehicle')).toHaveCount(0);
  await expect(conflictList.getByText('1 conflict need attention')).toBeVisible();

  // A live Dexie write must update the visible list without a page reload.
  await page.evaluate(async ({ uid, uniqueId }) => {
    const { vehiclesTable, syncOutboxTable } = await import(
      /* @vite-ignore */ '/src/services/localDb.ts'
    );
    const now = new Date();
    const localId = await vehiclesTable.add({
      userId: uid,
      nickname: 'Live Conflict',
      model: 'Live Test Vehicle',
      createdAt: now,
      updatedAt: now,
    });
    await syncOutboxTable.add({
      operationId: `conflict-center-${uniqueId}-live`,
      userId: uid,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId: 'live-remote',
      operationType: 'update',
      payload: {},
      createdAt: now,
      status: 'blocked',
      attemptCount: 1,
      blockedReason: 'Live blocked reason',
    });
  }, { uid: userA.localId, uniqueId: seeded.uniqueId });
  await expect(conflictList.getByText('2 conflicts need attention')).toBeVisible();
  await expect(conflictList.getByRole('heading', { name: 'Live Conflict' })).toBeVisible();

  // Re-seed Firebase Auth persistence through the shared emulator helper.
  // Reload lets the Firebase SDK initialize from the newly written auth state.
  await signInTestUser(page, accountB.email, password);
  await page.reload();
  await ensureOnDashboard(page);

  // Prove the browser restored account B before interpreting the UI result.
  const accountBState = await page.evaluate(async () => {
    const [{ auth }, { syncOutboxTable }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);
    const uid = auth.currentUser?.uid ?? null;
    const blockedVehicleUpdates = uid
      ? await syncOutboxTable
          .where('[userId+status]')
          .equals([uid, 'blocked'])
          .filter((operation) => operation.entityType === 'vehicle' && operation.operationType === 'update')
          .count()
      : 0;
    return { uid, blockedVehicleUpdates };
  });
  expect(accountBState.uid).toBe(userB.localId);
  expect(accountBState.blockedVehicleUpdates).toBe(1);

  await openConflictCenter();
  await expect(conflictList.getByRole('heading', { name: 'Conflict account-b' })).toBeVisible();
  await expect(conflictList.getByText('Conflict account-a')).toHaveCount(0);
  await expect(conflictList.getByText('Live Conflict')).toHaveCount(0);
  await expect(conflictList.getByText('1 conflict need attention')).toBeVisible();

  // Re-authenticate the original UID to cover same-UID session generation changes.
  await signInTestUser(page, accountA.email, password);
  await page.reload();
  await ensureOnDashboard(page);
  await openConflictCenter();
  await expect(conflictList.getByText('2 conflicts need attention')).toBeVisible();
  await expect(conflictList.getByRole('heading', { name: 'Conflict account-a' })).toBeVisible();
  await expect(conflictList.getByRole('heading', { name: 'Live Conflict' })).toBeVisible();
  await expect(conflictList.getByText('Conflict account-b')).toHaveCount(0);

  // Sign out and back into the same UID; the previous session must not leak state.
  await signInTestUser(page, accountA.email, password);
  await page.reload();
  await ensureOnDashboard(page);
  await openConflictCenter();
  await expect(conflictList.getByText('2 conflicts need attention')).toBeVisible();
  await expect(conflictList.getByRole('heading', { name: 'Conflict account-a' })).toBeVisible();
  await expect(conflictList.getByText('Conflict account-b')).toHaveCount(0);

  // The first UI slice is intentionally read-only and never exposes payload details.
  const conflictCenter = page.getByTestId('vehicle-conflict-center');
  await expect(conflictCenter.getByRole('button')).toHaveCount(0);
  await expect(conflictCenter.locator('input, textarea, select')).toHaveCount(0);
  await expect(page.getByText(new RegExp(`Private payload ${uniqueId}`))).toHaveCount(0);
});
