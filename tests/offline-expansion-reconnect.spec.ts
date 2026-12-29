import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';

type FirestoreDocument = {
  name?: string;
  fields?: Record<string, {
    stringValue?: string;
    integerValue?: string;
    booleanValue?: boolean;
  }>;
};

async function queryOwnedCollection(
  request: APIRequestContext,
  idToken: string,
  collectionId: string,
  uid: string,
): Promise<FirestoreDocument[]> {
  const response = await request.post(
    `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      headers: { Authorization: `Bearer ${idToken}` },
      data: {
        structuredQuery: {
          from: [{ collectionId }],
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
  expect(response.ok(), `${collectionId} owner-scoped Emulator query should succeed`).toBe(true);
  const data = await response.json();
  return Array.isArray(data)
    ? data.flatMap((entry: { document?: FirestoreDocument }) =>
        entry.document ? [entry.document] : [],
      )
    : [];
}

async function seedOwnedVehicle(page: Page, uid: string, uniqueId: string) {
  return page.evaluate(async ({ userId, suffix }) => {
    const [{ db }, localDbModule, { deliverVehicleMutation }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
    ]);
    const database = localDbModule.default;
    await database.open();
    const remoteId = `offline-expansion-parent-${suffix}`;
    const now = new Date();
    await deliverVehicleMutation(db, {
      operationId: `offline-expansion-parent-create-${suffix}`,
      userId,
      entityType: 'vehicle',
      remoteId,
      operationType: 'create',
      payload: {
        userId,
        nickname: `Offline expansion parent ${suffix}`,
        revision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      },
    });
    const localId = await localDbModule.vehiclesTable.add({
      userId,
      nickname: `Offline expansion parent ${suffix}`,
      createdAt: now,
      updatedAt: now,
    });
    await localDbModule.syncIdentityMapTable.add({
      userId,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId,
      remoteRevision: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { localId, remoteId };
  }, { userId: uid, suffix: uniqueId });
}

test('Fuel, Parts, Vehicle Documents and legacy Oil Changes replay offline CRUD after reconnect', async ({
  page,
  context,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `offline-expansion-e2e-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the offline expansion test account');
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const parent = await seedOwnedVehicle(page, user.localId, uniqueId);

  // Load every provider module while the browser is still online. The test then
  // exercises IndexedDB writes offline, not Vite's first-time module transport.
  await page.evaluate(async () => {
    await Promise.all([
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBFuelRecordProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBPartProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBOilChangeProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleDocumentProvider.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);
  });

  await context.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);

  const localResult = await page.evaluate(async ({ uid, vehicleId, suffix }) => {
    const [
      { IndexedDBFuelRecordProvider },
      { IndexedDBPartProvider },
      { IndexedDBOilChangeProvider },
      { IndexedDBVehicleDocumentProvider },
      localDbModule,
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBFuelRecordProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBPartProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBOilChangeProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleDocumentProvider.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);

    const fuel = new IndexedDBFuelRecordProvider(uid);
    const parts = new IndexedDBPartProvider(uid);
    const oil = new IndexedDBOilChangeProvider(uid);
    const documents = new IndexedDBVehicleDocumentProvider(uid);
    const date = new Date('2026-12-28T00:00:00.000Z');

    const fuelId = await fuel.addFuelRecord({
      vehicleId: String(vehicleId),
      date,
      odometer: 81000,
      liters: 45,
      totalCost: 95,
      fullTank: true,
      notes: `offline-fuel-${suffix}`,
    });
    await fuel.deleteFuelRecord(fuelId);

    const partId = await parts.addPart({
      vehicleId: String(vehicleId),
      name: `offline-part-${suffix}`,
      quantity: 4,
    });
    await parts.updatePart(partId, { quantity: 6 });
    await parts.deletePart(partId);

    await oil.addOilChange({
      vehicleId: String(vehicleId),
      date,
      odometer: 82000,
      notes: `offline-oil-${suffix}`,
    });
    const oilRows = await localDbModule.oilChangesTable.where('userId').equals(uid).toArray();
    const oilRow = oilRows.find((row: { notes?: string }) => row.notes === `offline-oil-${suffix}`);
    if (!oilRow || typeof oilRow.id !== 'number') {
      throw new Error('Legacy Oil Change did not retain its numeric local Dexie key');
    }
    await oil.updateOilChange(String(oilRow.id), { odometer: 83000 });
    await oil.deleteOilChange(String(oilRow.id));

    const title = `offline-document-${suffix}`;
    await documents.addVehicleDocument({
      vehicleId: String(vehicleId),
      type: 'insurance',
      title,
      expiryDate: new Date('2027-12-28T00:00:00.000Z'),
      notes: 'offline reconnect regression',
    });
    const documentRows = await localDbModule.vehicleDocumentsTable.where('userId').equals(uid).toArray();
    const document = documentRows.find((row: { title?: string }) => row.title === title);
    if (!document?.id) throw new Error('Vehicle Document did not persist locally');
    await documents.updateVehicleDocument(document.id, { notes: 'updated offline document' });
    await documents.deleteVehicleDocument(document.id);

    const outbox = await localDbModule.syncOutboxTable.where('userId').equals(uid).toArray();
    const expected = ['fuelRecord', 'part', 'oilChange', 'vehicleDocument'];
    const pending = outbox.filter((entry: { entityType: string; status: string }) =>
      expected.includes(entry.entityType) && entry.status === 'pending',
    );
    const counts = Object.fromEntries(expected.map((entityType) => [
      entityType,
      pending.filter((entry: { entityType: string }) => entry.entityType === entityType).length,
    ]));
    return {
      counts,
      fuelId,
      partId,
      oilLocalId: oilRow.id,
      documentId: document.id,
      localFuelExists: Boolean(await localDbModule.fuelRecordsTable.get(fuelId)),
      localPartExists: Boolean(await localDbModule.partsTable.get(partId)),
      localOilExists: Boolean(await localDbModule.oilChangesTable.get(oilRow.id)),
      localDocumentExists: Boolean(await localDbModule.vehicleDocumentsTable.get(document.id)),
    };
  }, { uid: user.localId, vehicleId: parent.localId, suffix: uniqueId });

  expect(localResult.counts).toEqual({
    fuelRecord: 2,
    part: 3,
    oilChange: 3,
    vehicleDocument: 3,
  });
  expect(localResult.localFuelExists).toBe(false);
  expect(localResult.localPartExists).toBe(false);
  expect(localResult.localOilExists).toBe(false);
  expect(localResult.localDocumentExists).toBe(false);
  expect(typeof localResult.oilLocalId).toBe('number');

  // The cloud must remain unchanged while the browser is offline.
  for (const collection of ['fuelRecords', 'parts', 'oilChanges', 'vehicleDocuments']) {
    const cloud = await queryOwnedCollection(request, signedIn.idToken, collection, user.localId);
    expect(cloud.some((doc) =>
      Object.values(doc.fields ?? {}).some((field) =>
        field.stringValue?.includes(uniqueId),
      ),
    ), `${collection} must not receive offline mutations before reconnect`).toBe(false);
  }

  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine === true);

  const expectedCollections = [
    { collection: 'fuelRecords', marker: `offline-fuel-${uniqueId}`, revision: '2' },
    { collection: 'parts', marker: `offline-part-${uniqueId}`, revision: '3' },
    { collection: 'oilChanges', marker: `offline-oil-${uniqueId}`, revision: '3' },
    { collection: 'vehicleDocuments', marker: `offline-document-${uniqueId}`, revision: null },
  ];

  for (const expected of expectedCollections) {
    await expect.poll(async () => {
      const cloud = await queryOwnedCollection(
        request,
        signedIn.idToken,
        expected.collection,
        user.localId,
      );
      const document = cloud.find((doc) =>
        Object.values(doc.fields ?? {}).some((field) =>
          field.stringValue === expected.marker,
        ),
      );
      return document ? {
        isDeleted: document.fields?.isDeleted?.booleanValue,
        revision: document.fields?.revision?.integerValue ?? null,
      } : null;
    }, { timeout: 20_000 }).toEqual({
      isDeleted: true,
      revision: expected.revision,
    });
  }

  const acknowledged = await page.evaluate(async ({ uid }) => {
    const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const rows = await syncOutboxTable.where('userId').equals(uid).toArray();
    return rows.filter((entry) =>
      ['fuelRecord', 'part', 'oilChange', 'vehicleDocument'].includes(entry.entityType),
    ).map((entry) => ({ entityType: entry.entityType, status: entry.status }));
  }, { uid: user.localId });

  expect(acknowledged.length).toBe(11);
  expect(acknowledged.every((entry: { status: string }) => entry.status === 'acknowledged')).toBe(true);
});
