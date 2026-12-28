import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const documentUrl = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

test('account worker replays real Inspection mutations after their Vehicle dependency and acknowledges them', async ({
  page,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `inspection-account-worker-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the account-worker test account');
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  // Unmount AppContent and its automatic useVehicles sync runtime before
  // constructing the deterministic worker queue. Firebase Auth persistence
  // survives the document navigation, so the direct worker still runs as the
  // same authenticated account without a competing background consumer.
  await page.goto('/robots.txt');
  const authenticatedUid = await page.evaluate(async () => {
    const [{ auth }, { onAuthStateChanged }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ 'firebase/auth'),
    ]);
    return new Promise<string>((resolve, reject) => {
      const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
        unsubscribe();
        if (!currentUser) {
          reject(new Error('Firebase Auth persistence did not restore the test account'));
          return;
        }
        resolve(currentUser.uid);
      }, reject);
    });
  });
  expect(authenticatedUid).toBe(user.localId);

  const prepared = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { IndexedDBVehicleProvider },
      { IndexedDBInspectionProvider },
      { auth },
      { syncOutboxTable },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBInspectionProvider.ts'),
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);

    if (auth.currentUser?.uid !== uid) {
      throw new Error('Firebase Auth must be initialized for the test account before running the worker');
    }

    const vehicleProvider = new IndexedDBVehicleProvider(uid);
    const inspectionProvider = new IndexedDBInspectionProvider(uid);
    const vehicleId = await vehicleProvider.addVehicle({
      nickname: `Inspection worker parent ${uniqueId}`,
    });
    await inspectionProvider.saveChecklistState(vehicleId, { brakes: true, lights: false });

    const logId = `inspection-worker-log-${uniqueId}`;
    const logDate = new Date('2026-12-28T10:00:00.000Z');
    await inspectionProvider.addInspectionLog({
      id: logId,
      vehicleId,
      vehicleName: `Inspection worker parent ${uniqueId}`,
      date: logDate,
      itemCount: 2,
      totalItems: 14,
    });

    const rows = await syncOutboxTable.where('userId').equals(uid).toArray();
    const vehicleCreate = rows.find((row) =>
      row.entityType === 'vehicle' && row.operationType === 'create' && row.localId === vehicleId,
    );
    const checklistCreate = rows.find((row) =>
      row.entityType === 'inspectionChecklistState' && row.operationType === 'create',
    );
    const logCreate = rows.find((row) =>
      row.entityType === 'inspectionLog' && row.operationType === 'create' && row.localId === logId,
    );
    if (!vehicleCreate?.sequence || !checklistCreate?.sequence || !logCreate?.sequence) {
      throw new Error('Expected durable Vehicle, checklist, and Inspection log outbox entries');
    }

    for (const child of [checklistCreate, logCreate]) {
      if (!(child.dependsOnOperationIds ?? []).includes(vehicleCreate.operationId)) {
        throw new Error(`Inspection operation ${child.operationId} is missing its Vehicle dependency`);
      }
    }

    // Deliberately put the parent later in queue order. The account worker must
    // honor operation dependencies rather than relying on sequence ordering.
    const lastSequence = rows.reduce((max, row) => Math.max(max, row.sequence ?? 0), 0);
    await syncOutboxTable.delete(vehicleCreate.sequence);
    await syncOutboxTable.add({
      ...vehicleCreate,
      sequence: lastSequence + 100,
    });

    return {
      vehicleRemoteId: vehicleCreate.remoteId,
      vehicleOperationId: vehicleCreate.operationId,
      checklistOperationId: checklistCreate.operationId,
      checklistRemoteId: checklistCreate.remoteId,
      logOperationId: logCreate.operationId,
      logRemoteId: logCreate.remoteId,
    };
  }, { uid: user.localId, uniqueId });

  const authHeaders = { Authorization: `Bearer ${signedIn.idToken}` };
  const beforeDelivery = await page.evaluate(async () => {
    const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('No authenticated account');
    return (await syncOutboxTable.where('userId').equals(uid).toArray()).map((row) => ({
      operationId: row.operationId,
      entityType: row.entityType,
      sequence: row.sequence,
      status: row.status,
      dependencies: row.dependsOnOperationIds ?? [],
    }));
  });

  const vehicleRow = beforeDelivery.find((row) => row.operationId === prepared.vehicleOperationId);
  const checklistRow = beforeDelivery.find((row) => row.operationId === prepared.checklistOperationId);
  const logRow = beforeDelivery.find((row) => row.operationId === prepared.logOperationId);
  expect(vehicleRow?.sequence).toBeGreaterThan(checklistRow?.sequence ?? 0);
  expect(vehicleRow?.sequence).toBeGreaterThan(logRow?.sequence ?? 0);

  // First pass sees child operations before their parent. They must remain
  // pending while the worker delivers only the Vehicle dependency.
  const firstPass = await page.evaluate(async (uid) => {
    const { processAccountSyncOutbox } = await import(
      /* @vite-ignore */ '/src/services/syncOutboxWorker.ts'
    );
    return processAccountSyncOutbox(uid, 10);
  }, user.localId);

  expect(firstPass).toMatchObject({ claimed: 1, completed: 1, blocked: 0 });
  const afterFirstPass = await page.evaluate(async ({ uid, operationIds }) => {
    const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const rows = await syncOutboxTable.where('userId').equals(uid).toArray();
    return operationIds.map((operationId) => {
      const row = rows.find((entry) => entry.operationId === operationId);
      return { operationId, status: row?.status, hasAcknowledgementTime: row?.acknowledgedAt instanceof Date && Number.isFinite(row.acknowledgedAt.getTime()) };
    });
  }, {
    uid: user.localId,
    operationIds: [
      prepared.vehicleOperationId,
      prepared.checklistOperationId,
      prepared.logOperationId,
    ],
  });
  expect(afterFirstPass).toEqual([
    expect.objectContaining({
      operationId: prepared.vehicleOperationId,
      status: 'acknowledged',
      hasAcknowledgementTime: true,
    }),
    expect.objectContaining({
      operationId: prepared.checklistOperationId,
      status: 'pending',
    }),
    expect.objectContaining({
      operationId: prepared.logOperationId,
      status: 'pending',
    }),
  ]);

  const vehicleDocument = await request.get(
    documentUrl('vehicles', prepared.vehicleRemoteId),
    { headers: authHeaders },
  );
  expect(vehicleDocument.ok(), 'Vehicle dependency must exist in Firestore before Inspection replay').toBe(true);
  expect((await request.get(documentUrl('inspectionChecklistStates', prepared.checklistRemoteId), {
    headers: authHeaders,
  })).status()).toBe(404);
  expect((await request.get(documentUrl('inspectionLogs', prepared.logRemoteId), {
    headers: authHeaders,
  })).status()).toBe(404);

  // Second pass can now claim and deliver both real Inspection operations.
  const secondPass = await page.evaluate(async (uid) => {
    const { processAccountSyncOutbox } = await import(
      /* @vite-ignore */ '/src/services/syncOutboxWorker.ts'
    );
    return processAccountSyncOutbox(uid, 10);
  }, user.localId);
  expect(secondPass).toMatchObject({ claimed: 2, completed: 2, blocked: 0 });

  const [checklistDocumentResponse, logDocumentResponse] = await Promise.all([
    request.get(documentUrl('inspectionChecklistStates', prepared.checklistRemoteId), {
      headers: authHeaders,
    }),
    request.get(documentUrl('inspectionLogs', prepared.logRemoteId), {
      headers: authHeaders,
    }),
  ]);
  expect(checklistDocumentResponse.ok()).toBe(true);
  expect(logDocumentResponse.ok()).toBe(true);

  const [checklistDocument, logDocument] = await Promise.all([
    checklistDocumentResponse.json(),
    logDocumentResponse.json(),
  ]);
  expect(checklistDocument.fields.userId.stringValue).toBe(user.localId);
  expect(checklistDocument.fields.vehicleId.stringValue).toBe(prepared.vehicleRemoteId);
  expect(checklistDocument.fields.checkedItems.mapValue.fields).toEqual({
    brakes: { booleanValue: true },
    lights: { booleanValue: false },
  });
  expect(checklistDocument.fields.isDeleted.booleanValue).toBe(false);
  expect(checklistDocument.fields.createOperationId.stringValue).toBe(prepared.checklistOperationId);
  expect(logDocument.fields.userId.stringValue).toBe(user.localId);
  expect(logDocument.fields.vehicleId.stringValue).toBe(prepared.vehicleRemoteId);
  expect(logDocument.fields.itemCount.integerValue).toBe('2');
  expect(logDocument.fields.totalItems.integerValue).toBe('14');

  const finalOutbox = await page.evaluate(async ({ uid, operationIds }) => {
    const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const rows = await syncOutboxTable.where('userId').equals(uid).toArray();
    return operationIds.map((operationId) => {
      const row = rows.find((entry) => entry.operationId === operationId);
      return {
        operationId,
        entityType: row?.entityType,
        status: row?.status,
        hasAcknowledgementTime: row?.acknowledgedAt instanceof Date && Number.isFinite(row.acknowledgedAt.getTime()),
        attemptCount: row?.attemptCount,
        claimToken: row?.claimToken,
        leaseExpiresAt: row?.leaseExpiresAt,
      };
    });
  }, {
    uid: user.localId,
    operationIds: [
      prepared.vehicleOperationId,
      prepared.checklistOperationId,
      prepared.logOperationId,
    ],
  });

  expect(finalOutbox).toEqual(expect.arrayContaining([
    expect.objectContaining({
      operationId: prepared.vehicleOperationId,
      entityType: 'vehicle',
      status: 'acknowledged',
      hasAcknowledgementTime: true,
      claimToken: undefined,
      leaseExpiresAt: undefined,
    }),
    expect.objectContaining({
      operationId: prepared.checklistOperationId,
      entityType: 'inspectionChecklistState',
      status: 'acknowledged',
      hasAcknowledgementTime: true,
      claimToken: undefined,
      leaseExpiresAt: undefined,
    }),
    expect.objectContaining({
      operationId: prepared.logOperationId,
      entityType: 'inspectionLog',
      status: 'acknowledged',
      hasAcknowledgementTime: true,
      claimToken: undefined,
      leaseExpiresAt: undefined,
    }),
  ]));
});
