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
    const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
    await auth.authStateReady();
    return auth.currentUser?.uid ?? null;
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


test('App-owned Inspection mirror materializes cloud checklist and logs into Dexie', async ({
  page,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `inspection-snapshot-runtime-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the snapshot-runtime test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const prepared = await page.evaluate(async ({ uid, uniqueId }) => {
    const [{ default: localDb, vehiclesTable, syncIdentityMapTable }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);
    const remoteVehicleId = `inspection-snapshot-vehicle-${uniqueId}`;
    const localVehicleId = await localDb.transaction(
      'rw',
      [vehiclesTable, syncIdentityMapTable],
      async () => {
        const id = await vehiclesTable.add({
          userId: uid,
          nickname: `Inspection snapshot parent ${uniqueId}`,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await syncIdentityMapTable.add({
          userId: uid,
          entityType: 'vehicle',
          localId: String(id),
          remoteId: remoteVehicleId,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        return id;
      },
    );
    return {
      localVehicleId: String(localVehicleId),
      remoteVehicleId,
      checklistId: `${uid}_${remoteVehicleId}`,
      logId: `inspection-snapshot-log-${uniqueId}`,
    };
  }, { uid: user.localId, uniqueId });

  const authHeaders = { Authorization: 'Bearer owner' };
  const vehicleSeed = await request.patch(documentUrl('vehicles', prepared.remoteVehicleId), {
    headers: authHeaders,
    data: {
      fields: {
        userId: { stringValue: user.localId },
        nickname: { stringValue: `Inspection snapshot parent ${uniqueId}` },
        lifecycle: { stringValue: 'active' },
        revision: { integerValue: '1' },
      },
    },
  });
  expect(vehicleSeed.ok(), await vehicleSeed.text()).toBe(true);

  const checklistSeed = await request.patch(
    documentUrl('inspectionChecklistStates', prepared.checklistId),
    {
      headers: authHeaders,
      data: {
        fields: {
          userId: { stringValue: user.localId },
          vehicleId: { stringValue: prepared.remoteVehicleId },
          checkedItems: {
            mapValue: { fields: { brakes: { booleanValue: true }, lights: { booleanValue: false } } },
          },
          isDeleted: { booleanValue: false },
          updatedAt: { timestampValue: '2026-12-28T10:00:00.000Z' },
        },
      },
    },
  );
  expect(checklistSeed.ok(), await checklistSeed.text()).toBe(true);

  const logSeed = await request.patch(documentUrl('inspectionLogs', prepared.logId), {
    // Admin-seed a legacy document without the new revision/receipt fields.
    headers: { Authorization: 'Bearer owner' },
    data: {
      fields: {
        userId: { stringValue: user.localId },
        vehicleId: { stringValue: prepared.remoteVehicleId },
        vehicleName: { stringValue: `Inspection snapshot parent ${uniqueId}` },
        date: { timestampValue: '2026-12-28T10:00:00.000Z' },
        itemCount: { integerValue: '2' },
        totalItems: { integerValue: '14' },
      },
    },
  });
  expect(logSeed.ok(), await logSeed.text()).toBe(true);

  // Re-emit the same readiness contract used by App after the account seed is complete.
  await page.evaluate((uid) => {
    window.dispatchEvent(new CustomEvent('vehicle-sync-ready', { detail: { userId: uid } }));
  }, user.localId);

  await expect.poll(async () => page.evaluate(async ({ uid, localVehicleId, logId }) => {
    const [{ inspectionChecklistStatesTable, inspectionLogsTable }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);
    const checklist = await inspectionChecklistStatesTable.get(localVehicleId);
    const log = await inspectionLogsTable.get(logId);
    if ((checklist?.userId ?? null) !== uid || (log?.userId ?? null) !== uid) return null;
    return {
      checkedItems: checklist.checkedItems,
      localLogVehicleId: log.vehicleId,
      logItemCount: log.itemCount,
      logTotalItems: log.totalItems,
    };
  }, {
    uid: user.localId,
    localVehicleId: prepared.localVehicleId,
    logId: prepared.logId,
  }), { timeout: 15000 }).toEqual({
    checkedItems: { brakes: true, lights: false },
    localLogVehicleId: prepared.localVehicleId,
    logItemCount: 2,
    logTotalItems: 14,
  });

  const checklistTombstone = await request.patch(
    documentUrl('inspectionChecklistStates', prepared.checklistId),
    {
      headers: authHeaders,
      data: {
        fields: {
          userId: { stringValue: user.localId },
          vehicleId: { stringValue: prepared.remoteVehicleId },
          checkedItems: { mapValue: { fields: {} } },
          isDeleted: { booleanValue: true },
          updatedAt: { timestampValue: '2026-12-28T10:00:01.000Z' },
        },
      },
    },
  );
  expect(checklistTombstone.ok(), await checklistTombstone.text()).toBe(true);

  const remoteLogDelete = await page.evaluate(async (logId) => {
    const [{ db }, { doc, serverTimestamp, updateDoc }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import('firebase/firestore'),
    ]);
    await updateDoc(doc(db, 'inspectionLogs', logId), {
      isDeleted: true,
      updatedAt: serverTimestamp(),
      lastMutationOperationId: `rules-test-delete-${logId}`,
    });
    return true;
  }, prepared.logId);
  expect(remoteLogDelete).toBe(true);

  await expect.poll(async () => page.evaluate(async ({ localVehicleId, logId }) => {
    const { inspectionChecklistStatesTable, inspectionLogsTable } =
      await import(/* @vite-ignore */ '/src/services/localDb.ts');
    return {
      checklist: await inspectionChecklistStatesTable.get(localVehicleId) ?? null,
      log: await inspectionLogsTable.get(logId) ?? null,
    };
  }, { localVehicleId: prepared.localVehicleId, logId: prepared.logId }), { timeout: 15000 }).toEqual({
    checklist: null,
    log: null,
  });
});


test('Inspection pending detection uses generated IndexedDB sequence and serializes against concurrent deletion', async ({
  page,
}) => {
  const uniqueId = Date.now().toString();
  const email = `inspection-outbox-sequence-${uniqueId}@example.com`;
  const password = 'password123';
  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the IndexedDB sequence test account');
  await signInTestUser(page, email, password);
  await page.goto('/robots.txt');

  const outcome = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { IndexedDBVehicleProvider },
      { IndexedDBInspectionProvider },
      { reconcileInspectionLogsSnapshot },
      { getOutboxOperationsForEntity },
      { syncOutboxTable, inspectionLogsTable, syncIdentityMapTable },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBInspectionProvider.ts'),
      import(/* @vite-ignore */ '/src/services/inspectionSnapshotReconciliation.ts'),
      import(/* @vite-ignore */ '/src/services/outboxQueries.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
    ]);
    const vehicleProvider = new IndexedDBVehicleProvider(uid);
    const inspectionProvider = new IndexedDBInspectionProvider(uid);
    const vehicleId = await vehicleProvider.addVehicle({ nickname: `Sequence parent ${uniqueId}` });
    const logId = `sequence-log-${uniqueId}`;
    await inspectionProvider.addInspectionLog({
      id: logId, vehicleId, vehicleName: 'Sequence parent',
      date: new Date(), itemCount: 1, totalItems: 2,
    });

    const created = await getOutboxOperationsForEntity(uid, 'inspectionLog', logId);
    if (created.length !== 1 || !Number.isSafeInteger(created[0].sequence)) {
      throw new Error('Dexie must assign a numeric auto-increment sequence to the Inspection create operation');
    }
    const createSequence = created[0].sequence;
    // Verify the compound index against a real browser-generated key rather
    // than assuming the sequence component is populated by Dexie.
    const compoundIndexRows = await syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(
        [uid, 'inspectionLog', logId, 0],
        [uid, 'inspectionLog', logId, Number.MAX_SAFE_INTEGER],
      )
      .toArray();
    const before = await reconcileInspectionLogsSnapshot(uid, []);
    const localAfterFirstSnapshot = await inspectionLogsTable.get(logId);
    if (before.skippedPending !== 1 || !localAfterFirstSnapshot) {
      throw new Error('A full server snapshot must not remove a log with a pending create operation');
    }

    // Race a full snapshot that reports absence against the local delete.
    // IndexedDB read-write transactions must serialize these operations.
    const [reconciled] = await Promise.all([
      reconcileInspectionLogsSnapshot(uid, []),
      inspectionProvider.deleteInspectionLog(logId),
    ]);
    const operations = await getOutboxOperationsForEntity(uid, 'inspectionLog', logId);
    const row = await inspectionLogsTable.get(logId);
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]').equals([uid, 'inspectionLog', logId]).first();
    return {
      createSequence,
      compoundIndexCount: compoundIndexRows.length,
      sequences: operations.map((operation) => operation.sequence),
      operationTypes: operations.map((operation) => operation.operationType),
      statuses: operations.map((operation) => operation.status),
      localRowExists: Boolean(row),
      remoteDeleted: identity?.remoteDeleted ?? false,
      reconcileSkippedPending: reconciled.skippedPending,
    };
  }, { uid: user.localId, uniqueId });

  expect(outcome.createSequence).toEqual(expect.any(Number));
  expect(outcome.compoundIndexCount).toBe(1);
  expect(outcome.sequences.every((sequence) => Number.isSafeInteger(sequence))).toBe(true);
  expect(outcome.operationTypes).toContain('create');
  expect(outcome.operationTypes).toContain('delete');
  expect(outcome.statuses.every((status) => status === 'pending')).toBe(true);
  expect(outcome.localRowExists).toBe(false);
  expect(outcome.remoteDeleted).toBe(true);
});
