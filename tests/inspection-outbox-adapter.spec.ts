import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Inspection outbox create/update/delete retries are owner-scoped and idempotent', async ({ page }) => {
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
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/inspectionOutboxAdapter.ts'),
    ]);
    const vehicleId = `inspection-parent-${uniqueId}`;
    const checklistId = `${uid}_${vehicleId}`;
    const logId = `inspection-log-${uniqueId}`;
    const createdAt = new Date('2026-12-26T12:00:00.000Z');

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
      payload: { ...checklistCreate.payload, checkedItems: { brakes: false, lights: true } },
    };
    const checklistUpdated = await deliverInspectionMutation(db, checklistUpdate);
    const checklistUpdateRetried = await deliverInspectionMutation(db, checklistUpdate);

    const logCreate = {
      operationId: `log-create-${uniqueId}`,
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

    const { doc, getDoc } = await import('firebase/firestore');
    const checklistSnapshot = await getDoc(doc(db, 'inspectionChecklistStates', checklistId));
    const logSnapshot = await getDoc(doc(db, 'inspectionLogs', logId));
    return {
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
      checklistExistsAfterDelete: checklistSnapshot.exists(),
      logExistsAfterDelete: logSnapshot.exists(),
    };
  }, { uid: user.localId, uniqueId });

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
  expect(result.checklistExistsAfterDelete).toBe(false);
  expect(result.logExistsAfterDelete).toBe(false);
});
