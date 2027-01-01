import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const documentUrl = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

test('Inspection outbox create/update/delete retries are owner-scoped and idempotent', async ({ page, request }) => {
  const uniqueId = Date.now().toString();
  const email = `inspection-outbox-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      { deliverVehicleMutation },
      { deliverInspectionMutation },
      { FirestoreInspectionProvider },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/inspectionOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/providers/FirestoreInspectionProvider.ts'),
    ]);
    const vehicleId = `inspection-parent-${uniqueId}`;
    const checklistId = `${uid}_${vehicleId}`;
    const logId = `inspection-log-${uniqueId}`;
    // Keep the create intent older than the server timestamp and the update
    // intent safely newer, so the test exercises an update rather than a stale retry.
    const createdAt = new Date(Date.now() - 60_000);

    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Inspection parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const checklistCreate = {
      operationId: `checklist-create-${uniqueId}`,
      createdAt,
      userId: uid,
      entityType: 'inspectionChecklistState' as const,
      remoteId: checklistId,
      operationType: 'create' as const,
      payload: {
        userId: uid,
        vehicleId,
        checkedItems: { brakes: true },
        updatedAt: createdAt,
      },
    };
    const checklistCreated = await deliverInspectionMutation(db, checklistCreate);
    const checklistRetried = await deliverInspectionMutation(db, checklistCreate);
    const checklistUpdate = {
      ...checklistCreate,
      operationId: `checklist-update-${uniqueId}`,
      operationType: 'update' as const,
      payload: { ...checklistCreate.payload, checkedItems: { brakes: false, lights: true }, updatedAt: new Date(Date.now() + 60_000) },
    };
    const checklistUpdated = await deliverInspectionMutation(db, checklistUpdate);
    const checklistUpdateRetried = await deliverInspectionMutation(db, checklistUpdate);

    const logCreate = {
      operationId: `log-create-${uniqueId}`,
      createdAt,
      userId: uid,
      entityType: 'inspectionLog' as const,
      remoteId: logId,
      operationType: 'create' as const,
      payload: {
        userId: uid,
        vehicleId,
        vehicleName: 'Inspection parent',
        date: createdAt,
        itemCount: 2,
        totalItems: 14,
      },
    };
    const logCreated = await deliverInspectionMutation(db, logCreate);
    const logRetried = await deliverInspectionMutation(db, logCreate);

    const checklistDelete = {
      ...checklistCreate,
      operationId: `checklist-delete-${uniqueId}`,
      createdAt: new Date('2026-12-26T12:00:02.000Z'),
      operationType: 'delete' as const,
      payload: { vehicleId },
    };
    const checklistDeleted = await deliverInspectionMutation(db, checklistDelete);
    const checklistDeleteRetried = await deliverInspectionMutation(db, checklistDelete);
    const logDelete = {
      ...logCreate,
      operationId: `log-delete-${uniqueId}`,
      operationType: 'delete' as const,
      payload: { vehicleId },
    };
    const logDeleted = await deliverInspectionMutation(db, logDelete);
    const logDeleteRetried = await deliverInspectionMutation(db, logDelete);

    const missingLogId = `inspection-missing-log-${uniqueId}`;
    const missingLogDelete = await deliverInspectionMutation(db, {
      ...logDelete,
      operationId: `log-delete-missing-${uniqueId}`,
      remoteId: missingLogId,
    });

    // Exercise the actual online provider path: a tombstone must clear the old
    // map, and a later save must replace it rather than merge stale keys back.
    const inspectionProvider = new FirestoreInspectionProvider(uid);
    await inspectionProvider.saveChecklistState(vehicleId, { a: true });
    await inspectionProvider.clearChecklistState(vehicleId);
    await inspectionProvider.saveChecklistState(vehicleId, { b: true });

    return {
      checklistId,
      logId,
      missingLogId,
      missingLogDelete,
      checklistCreated,
      checklistRetried,
      checklistUpdated,
      checklistUpdateRetried,
      logCreated,
      logRetried,
      checklistDeleted,
      checklistDeleteRetried,
      logDeleted,
      logDeleteRetried,
    };
  }, { uid: user.localId, uniqueId });

  const authHeaders = { Authorization: `Bearer ${user.idToken}` };
  const [checklistSnapshot, logSnapshot, missingLogSnapshot] = await Promise.all([
    request.get(documentUrl('inspectionChecklistStates', result.checklistId), { headers: authHeaders }),
    request.get(documentUrl('inspectionLogs', result.logId), { headers: authHeaders }),
    request.get(documentUrl('inspectionLogs', result.missingLogId), { headers: authHeaders }),
  ]);

  expect(result.checklistCreated).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.checklistRetried).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.checklistUpdated).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.checklistUpdateRetried).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.logCreated).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.logRetried).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.checklistDeleted).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.checklistDeleteRetried).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.logDeleted).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.logDeleteRetried).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.missingLogDelete).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(checklistSnapshot.ok()).toBe(true);
  const checklistDocument = await checklistSnapshot.json();
  expect(checklistDocument.fields.isDeleted.booleanValue).toBe(false);
  expect(checklistDocument.fields.checkedItems.mapValue.fields).toEqual({
    b: { booleanValue: true },
  });
  expect(logSnapshot.ok()).toBe(true);
  const logDocument = await logSnapshot.json();
  expect(logDocument.fields.isDeleted.booleanValue).toBe(true);
  expect(logDocument.fields.lastMutationOperationId.stringValue).toBe(`log-delete-${uniqueId}`);
  expect(logDocument.fields.updatedAt.timestampValue).toBeTruthy();
  expect(missingLogSnapshot.ok()).toBe(true);
  const missingLogDocument = await missingLogSnapshot.json();
  expect(missingLogDocument.fields.isDeleted.booleanValue).toBe(true);
  expect(missingLogDocument.fields.lastMutationOperationId.stringValue).toBe(`log-delete-missing-${uniqueId}`);
  expect(missingLogDocument.fields.updatedAt.timestampValue).toBeTruthy();
});
