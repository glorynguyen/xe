import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Fuel Record outbox adapter enforces parent ownership, receipts and tombstone deletes', async ({
  page,
  request,
}) => {
  const projectId = 'demo-test-project';
  const firestore = 'http://127.0.0.1:8081';
  const documentUrl = (id: string) =>
    `${firestore}/v1/projects/${projectId}/databases/(default)/documents/fuelRecords/${id}`;
  const uniqueId = Date.now().toString();
  const email = `fuel-record-outbox-${uniqueId}@example.com`;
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
      { deliverVehicleDelete },
      { deliverFuelRecordMutation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleDeleteOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/fuelRecordOutboxAdapter.ts'),
    ]);

    const vehicleId = `fuel-parent-${uniqueId}`;
    const fuelId = `fuel-record-${uniqueId}`;
    const createdAt = new Date('2026-12-27T10:00:00.000Z');

    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Fuel record parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const create = {
      operationId: `fuel-create-${uniqueId}`,
      userId: uid,
      entityType: 'fuelRecord' as const,
      remoteId: fuelId,
      operationType: 'create' as const,
      createdAt,
      payload: {
        userId: uid,
        vehicleId,
        date: new Date('2026-12-26T00:00:00.000Z'),
        odometer: 52000,
        liters: 38.5,
        totalCost: 75,
        fullTank: true,
        notes: 'Fuel record replay',
        createdAt,
      },
    };
    const created = await deliverFuelRecordMutation(db, create);
    const createRetry = await deliverFuelRecordMutation(db, create);

    const deletion = {
      ...create,
      operationId: `fuel-delete-${uniqueId}`,
      operationType: 'delete' as const,
      payload: { vehicleId },
    };
    const deleted = await deliverFuelRecordMutation(db, deletion);
    const deleteRetry = await deliverFuelRecordMutation(db, deletion);

    let occupiedIdConflict = false;
    try {
      await deliverFuelRecordMutation(db, {
        ...create,
        operationId: `different-fuel-create-${uniqueId}`,
      });
    } catch (error) {
      occupiedIdConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    const deletingVehicleId = `fuel-parent-deleting-${uniqueId}`;
    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-deleting-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: deletingVehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Deleting parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });
    await deliverVehicleDelete(db, {
      operationId: `vehicle-delete-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: deletingVehicleId,
      operationType: 'delete',
      payload: null,
      baseRevision: 1,
    });

    let parentDeletingBlocked = false;
    try {
      await deliverFuelRecordMutation(db, {
        ...create,
        operationId: `fuel-under-deleting-parent-${uniqueId}`,
        remoteId: `fuel-under-deleting-parent-${uniqueId}`,
        payload: { ...create.payload, vehicleId: deletingVehicleId },
      });
    } catch (error) {
      parentDeletingBlocked = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    return {
      fuelId, created, createRetry, deleted, deleteRetry,
      occupiedIdConflict, parentDeletingBlocked,
    };
  }, { uid: user.localId, uniqueId });

  const response = await request.get(documentUrl(result.fuelId), {
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  expect(response.ok()).toBe(true);
  const document = await response.json();

  expect(result.created).toEqual({ revision: 1, alreadyApplied: false });
  expect(result.createRetry).toEqual({ revision: 1, alreadyApplied: true });
  expect(result.deleted).toEqual({ revision: 2, alreadyApplied: false });
  expect(result.deleteRetry).toEqual({ revision: 2, alreadyApplied: true });
  expect(result.occupiedIdConflict).toBe(true);
  expect(result.parentDeletingBlocked).toBe(true);
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('2');
  expect(document.fields.lastMutationOperationId.stringValue).toContain('fuel-delete-');
});
