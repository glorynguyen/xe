import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { readIndexedDB } from './utils/db';
import { ensureOnDashboard } from './fixtures';

const DB_NAME = 'OilReminderDB';
const PROJECT_ID = 'demo-test-project';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';

interface EmulatorVehicleDocument {
  name?: string;
  fields?: Record<string, { stringValue?: string; integerValue?: string; booleanValue?: boolean }>;
}

async function queryVehicles(request: APIRequestContext, idToken: string, uid: string) {
  const response = await request.post(
    `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      headers: { Authorization: `Bearer ${idToken}` },
      data: {
        structuredQuery: {
          from: [{ collectionId: 'vehicles' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'userId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
        },
      },
    },
  );
  expect(response.ok(), 'Firestore Emulator owner-scoped query should succeed').toBe(true);
  const data = await response.json();
  return Array.isArray(data)
    ? data.flatMap((entry: { document?: EmulatorVehicleDocument }) =>
        entry.document ? [entry.document] : [],
      )
    : [];
}

async function queryMaintenanceRecords(request: APIRequestContext, idToken: string, uid: string) {
  const response = await request.post(
    FIRESTORE_EMULATOR_URL + '/v1/projects/' + PROJECT_ID + '/databases/(default)/documents:runQuery',
    {
      headers: { Authorization: 'Bearer ' + idToken },
      data: {
        structuredQuery: {
          from: [{ collectionId: 'maintenanceRecords' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'userId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
        },
      },
    },
  );
  expect(response.ok(), 'Firestore Emulator Maintenance Record query should succeed').toBe(true);
  const data = await response.json();
  return Array.isArray(data)
    ? data.flatMap((entry: { document?: EmulatorVehicleDocument }) =>
        entry.document ? [entry.document] : [],
      )
    : [];
}

async function openAuthenticatedDashboard(page: Page, email: string, password: string, uid: string) {
  await page.addInitScript((userId: string) => {
    window.localStorage.setItem('installPromptDismissed', 'permanent');
    // This account is already migrated; isolate the incremental offline CRUD path.
    window.localStorage.setItem(`migration_completed_${userId}`, 'true');
  }, uid);
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);
  return signedIn;
}

test('Vehicle CRUD is local-first offline and replays create/update/delete to Firestore after reconnect', async ({
  page,
  context,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-offline-replay-${uniqueId}@example.com`;
  const password = 'password123';
  const initialName = `Offline Vehicle ${uniqueId}`;
  const updatedName = `Updated Offline Vehicle ${uniqueId}`;

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  const signedIn = await openAuthenticatedDashboard(page, email, password, user.localId);
  expect(signedIn.localId).toBe(user.localId);

  await context.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);

  // Create through the real UI while offline.
  await page.getByTestId('add-vehicle-btn').filter({ visible: true }).first().click();
  await page.locator('input#nickname').fill(initialName);
  await page.locator('form').getByRole('button', { name: 'Add Vehicle', exact: true }).click();
  await expect(page.locator('.vehicle-card').filter({ hasText: initialName })).toBeVisible();

  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      id: number; userId?: string; nickname: string;
    }>;
    return vehicles.find((row) => row.userId === user.localId && row.nickname === initialName)?.id ?? 0;
  }).toBeGreaterThan(0);
  const localRowsAfterCreate = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
    id: number; userId?: string; nickname: string;
  }>;
  const localCreate = localRowsAfterCreate.find((row) =>
    row.userId === user.localId && row.nickname === initialName,
  )!;

  // Update via the same provider used by the application; the update is also durable offline.
  await page.evaluate(async ({ uid, localId, nickname }) => {
    const { IndexedDBVehicleProvider } = await import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts');
    await new IndexedDBVehicleProvider(uid).updateVehicle(String(localId), { nickname });
  }, { uid: user.localId, localId: localCreate.id, nickname: updatedName });

  await expect.poll(async () => {
    const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
      userId: string; entityType: string; operationType: string; status: string;
    }>;
    return outbox.filter((entry) =>
      entry.userId === user.localId && entry.entityType === 'vehicle' && entry.status === 'pending',
    ).map((entry) => entry.operationType).sort();
  }).toEqual(['create', 'update']);

  const cloudBeforeReconnect = await queryVehicles(request, signedIn.idToken, user.localId);
  expect(cloudBeforeReconnect.some((doc) =>
    doc.fields?.nickname?.stringValue === initialName || doc.fields?.nickname?.stringValue === updatedName,
  )).toBe(false);

  // Queue a real Maintenance Record while its Vehicle create/update dependencies
  // are still offline. Reconnect must deliver the dependency chain in order.
  await page.evaluate(async ({ uid, localVehicleId }) => {
    const { IndexedDBMaintenanceRecordProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBMaintenanceRecordProvider.ts'
    );
    const provider = new IndexedDBMaintenanceRecordProvider(uid);
    await provider.addMaintenanceRecord({
      vehicleId: String(localVehicleId),
      reminderTypeId: 'oil-change',
      date: new Date('2026-12-27T00:00:00.000Z'),
      odometer: 52000,
      notes: 'Offline maintenance replay regression',
    });
    const records = await (await import(/* @vite-ignore */ '/src/services/localDb.ts'))
      .maintenanceRecordsTable.toArray();
    const created = records.find((record: { userId?: string; notes?: string }) =>
      record.userId === uid && record.notes === 'Offline maintenance replay regression',
    );
    if (!created?.id) throw new Error('Offline Maintenance Record was not persisted locally');
    await provider.updateMaintenanceRecord(String(created.id), {
      odometer: 53000,
      notes: 'Updated offline maintenance replay regression',
    });
  }, { uid: user.localId, localVehicleId: localCreate.id });

  await expect.poll(async () => {
    const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
      entityType: string; operationType: string; status: string;
    }>;
    return outbox.filter((entry) =>
      entry.entityType === 'maintenanceRecord' && entry.status === 'pending',
    ).map((entry) => entry.operationType);
  }).toEqual(['create', 'update']);

  // Inspection remains out of scope and must not be dispatched by this rollout.
  await page.evaluate(async (uid) => {
    const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    await syncOutboxTable.add({
      operationId: `vehicle-document-sentinel-${uid}`,
      userId: uid,
      entityType: 'vehicleDocument',
      localId: 'sentinel',
      remoteId: 'sentinel',
      operationType: 'create',
      payload: { userId: uid },
      createdAt: new Date(),
      status: 'pending',
      attemptCount: 0,
    });
  }, user.localId);

  await expect.poll(async () => {
    const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
      operationId: string; entityType: string; status: string;
    }>;
    return outbox.filter((entry) => entry.entityType === 'vehicle' && entry.status === 'pending').length;
  }).toBe(2);

  // Close the running app while offline without asking Chromium to fetch the
  // uncached Vite shell. IndexedDB and Firebase Auth persistence survive this
  // navigation; relaunch online must restore sync readiness and replay the queue.
  await page.goto('about:blank');
  await context.setOffline(false);
  await page.goto('/');
  await ensureOnDashboard(page);
  await expect(page.locator('.vehicle-card').filter({ hasText: updatedName })).toBeVisible();
  await page.waitForFunction(() => navigator.onLine === true);

  await expect.poll(async () => {
    const cloud = await queryVehicles(request, signedIn.idToken, user.localId);
    const document = cloud.find((doc) => doc.fields?.nickname?.stringValue === updatedName);
    return document ? {
      nickname: document.fields?.nickname?.stringValue,
      revision: document.fields?.revision?.integerValue,
    } : null;
  }).toEqual({ nickname: updatedName, revision: '2' });

  await expect.poll(async () => {
    const [cloud, vehicles] = await Promise.all([
      queryMaintenanceRecords(request, signedIn.idToken, user.localId),
      queryVehicles(request, signedIn.idToken, user.localId),
    ]);
    const document = cloud.find((doc) =>
      doc.fields?.notes?.stringValue === 'Updated offline maintenance replay regression',
    );
    const remoteVehicle = vehicles.find((doc) =>
      doc.fields?.nickname?.stringValue === updatedName,
    );
    return document ? {
      vehicleIdMatches: document.fields?.vehicleId?.stringValue === remoteVehicle?.name?.split('/').pop(),
      revision: document.fields?.revision?.integerValue,
      odometer: document.fields?.odometer?.integerValue,
      isDeleted: document.fields?.isDeleted?.booleanValue,
    } : null;
  }).toEqual({
    vehicleIdMatches: true,
    revision: '2',
    odometer: '53000',
    isDeleted: false,
  });

  // An older active Firestore snapshot must not regress the acknowledged local row.
  const updatedCloud = await queryVehicles(request, signedIn.idToken, user.localId);
  const updatedDocument = updatedCloud.find((doc) =>
    doc.fields?.nickname?.stringValue === updatedName,
  );
  expect(updatedDocument?.name).toBeTruthy();
  const remoteVehicleId = updatedDocument!.name!.split('/').pop()!;

  // Existing child records keep the Firestore Vehicle document ID in cloud
  // storage, while UI callers use the local Dexie key. Verify both directions
  // through the real provider against the Firebase Emulator.
  const legacyMaintenanceId = `legacy-vehicle-ref-${uniqueId}`;
  const legacyMaintenanceResponse = await request.patch(
    `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/maintenanceRecords/${legacyMaintenanceId}`,
    {
      headers: { Authorization: 'Bearer owner' },
      data: {
        fields: {
          userId: { stringValue: user.localId },
          // Firestore child queries are intentionally scoped to the canonical
          // remote Vehicle ID; the provider must normalize it back to the local key.
          vehicleId: { stringValue: remoteVehicleId },
          reminderTypeId: { stringValue: 'oil-change' },
          date: { timestampValue: '2026-12-26T00:00:00.000Z' },
          odometer: { integerValue: '11000' },
          notes: { stringValue: 'Remote-ID maintenance reference' },
          isDeleted: { booleanValue: false },
          revision: { integerValue: '1' },
        },
      },
    },
  );
  expect(legacyMaintenanceResponse.ok(), 'legacy child record should be seedable in Firestore Emulator').toBe(true);

  const maintenanceIdentityRoundTrip = await page.evaluate(async ({ uid, localVehicleId }) => {
    const { FirestoreMaintenanceRecordProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/FirestoreMaintenanceRecordProvider.ts'
    );
    const provider = new FirestoreMaintenanceRecordProvider(uid);
    await provider.addMaintenanceRecord({
      vehicleId: String(localVehicleId),
      reminderTypeId: 'oil-change',
      date: new Date('2026-12-27T00:00:00.000Z'),
      odometer: 12000,
      notes: 'Vehicle identity round-trip regression',
    });
    return await new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          unsubscribe();
          reject(new Error('Timed out waiting for normalized maintenance record'));
        }
      }, 5000);
      const unsubscribe = provider.getMaintenanceRecords((records) => {
        if (records.some((record) =>
          record.notes === 'Vehicle identity round-trip regression' &&
          record.vehicleId === String(localVehicleId),
        ) && records.some((record) =>
          record.notes === 'Remote-ID maintenance reference' &&
          record.vehicleId === String(localVehicleId),
        )) {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          unsubscribe();
          resolve(true);
        }
      }, String(localVehicleId));
    });
  }, { uid: user.localId, localVehicleId: localCreate.id });
  expect(maintenanceIdentityRoundTrip).toBe(true);
  const staleSnapshotResult = await page.evaluate(async ({ uid, remoteId, nickname }) => {
    const { materializeVehicleSnapshot } = await import(
      /* @vite-ignore */ '/src/services/vehicleSnapshotReconciliation.ts'
    );
    const now = new Date('2026-12-26T00:00:00.000Z');
    return materializeVehicleSnapshot(uid, [{
      id: remoteId,
      data: {
        userId: uid,
        nickname,
        revision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      },
    }], now);
  }, { uid: user.localId, remoteId: remoteVehicleId, nickname: initialName });
  expect(staleSnapshotResult.skippedStale).toBe(1);
  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      id: number; syncRevision?: number; nickname: string;
    }>;
    const local = vehicles.find((vehicle) => vehicle.id === localCreate.id);
    return local ? { nickname: local.nickname, revision: local.syncRevision } : null;
  }).toEqual({ nickname: updatedName, revision: 2 });

  await expect.poll(async () => {
    const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
      operationId: string; entityType: string; status: string; acknowledgedRevision?: number;
    }>;
    const vehicleOperations = outbox.filter((entry) => entry.entityType === 'vehicle');
    const maintenanceOperations = outbox.filter((entry) => entry.entityType === 'maintenanceRecord');
    const sentinel = outbox.find((entry) => entry.operationId === `vehicle-document-sentinel-${user.localId}`);
    return {
      vehicleStatuses: vehicleOperations.map((entry) => entry.status).sort(),
      revisions: vehicleOperations.map((entry) => entry.acknowledgedRevision).sort(),
      maintenanceStatuses: maintenanceOperations.map((entry) => entry.status).sort(),
      maintenanceRevisions: maintenanceOperations.map((entry) => entry.acknowledgedRevision).sort(),
      sentinelStatus: sentinel?.status,
    };
  }).toEqual({
    vehicleStatuses: ['acknowledged', 'acknowledged'],
    revisions: [1, 2],
    maintenanceStatuses: ['acknowledged', 'acknowledged'],
    maintenanceRevisions: [1, 2],
    sentinelStatus: 'pending',
  });
  await expect.poll(async () => {
    const vehicles = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
      id: number; syncRevision?: number; nickname: string;
    }>;
    return vehicles.find((vehicle) => vehicle.id === localCreate.id)?.syncRevision;
  }).toBe(2);

  // Delete while offline, then verify the tombstone and cascade are replayed online.
  await context.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);
  await page.evaluate(async ({ uid, localId }) => {
    const { IndexedDBVehicleProvider } = await import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts');
    await new IndexedDBVehicleProvider(uid).deleteVehicle(String(localId));
  }, { uid: user.localId, localId: localCreate.id });
  await expect(page.locator('.vehicle-card').filter({ hasText: updatedName })).toHaveCount(0);

  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine === true);
  await expect.poll(async () => {
    const cloud = await queryVehicles(request, signedIn.idToken, user.localId);
    const document = cloud.find((doc) => doc.fields?.nickname?.stringValue === updatedName);
    return document ? {
      lifecycle: document.fields?.lifecycle?.stringValue,
      revision: document.fields?.revision?.integerValue,
    } : null;
  }).toEqual({ lifecycle: 'deleting', revision: '3' });

  await expect.poll(async () => {
    const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
      entityType: string; operationType: string; status: string; acknowledgedRevision?: number;
    }>;
    const deletion = outbox.find((entry) => entry.entityType === 'vehicle' && entry.operationType === 'delete');
    return deletion ? { status: deletion.status, revision: deletion.acknowledgedRevision } : null;
  }).toEqual({ status: 'acknowledged', revision: 3 });

  await page.reload();
  await ensureOnDashboard(page);
  await expect(page.locator('.vehicle-card').filter({ hasText: updatedName })).toHaveCount(0);

  // Reload after the delete has been acknowledged. The cache may retain a
  // hidden tombstone or have no row, but it must never resurrect an active Vehicle.
  await page.reload();
  await ensureOnDashboard(page);
  await expect(page.locator('.vehicle-card').filter({ hasText: updatedName })).toHaveCount(0);
  const localRows = await readIndexedDB(page, DB_NAME, 'vehicles') as Array<{
    userId?: string; nickname: string; lifecycle?: string;
  }>;
  expect(localRows.filter((row) =>
    row.userId === user.localId && row.nickname === updatedName && row.lifecycle !== 'deleting',
  )).toHaveLength(0);
});


test('two tabs share one account lease while both replay Vehicle mutations', async ({
  page,
  context,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `multi-tab-offline-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the multi-tab test account');
  const signedIn = await openAuthenticatedDashboard(page, email, password, user.localId);

  const secondPage = await context.newPage();
  await secondPage.goto('/');
  await ensureOnDashboard(secondPage);

  await context.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);
  await Promise.all([
    page.evaluate(async ({ uid, nickname }) => {
      const { IndexedDBVehicleProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'
      );
      await new IndexedDBVehicleProvider(uid).addVehicle({ nickname });
    }, { uid: user.localId, nickname: `Tab One ${uniqueId}` }),
    secondPage.evaluate(async ({ uid, nickname }) => {
      const { IndexedDBVehicleProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'
      );
      await new IndexedDBVehicleProvider(uid).addVehicle({ nickname });
    }, { uid: user.localId, nickname: `Tab Two ${uniqueId}` }),
  ]);

  await context.setOffline(false);
  await expect.poll(async () => {
    const cloud = await queryVehicles(request, signedIn.idToken, user.localId);
    return cloud.filter((doc) =>
      doc.fields?.nickname?.stringValue === `Tab One ${uniqueId}` ||
      doc.fields?.nickname?.stringValue === `Tab Two ${uniqueId}`,
    ).length;
  }).toBe(2);

  const outbox = await readIndexedDB(page, DB_NAME, 'syncOutbox') as Array<{
    userId: string; entityType: string; operationType: string; status: string;
  }>;
  expect(outbox.filter((entry) =>
    entry.userId === user.localId && entry.entityType === 'vehicle' &&
    entry.operationType === 'create',
  ).every((entry) => entry.status === 'acknowledged')).toBe(true);

  await secondPage.close();
});
