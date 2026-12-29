import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('legacy Oil Change adapter preserves collection identity with revisioned receipts and tombstones', async ({
  page,
  request,
}) => {
  const projectId = 'demo-test-project';
  const firestore = 'http://127.0.0.1:8081';
  const uniqueId = Date.now().toString();
  const email = `legacy-oil-outbox-${uniqueId}@example.com`;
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
      { deliverOilChangeMutation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleDeleteOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/oilChangeOutboxAdapter.ts'),
    ]);
    const createdAt = new Date('2026-12-27T10:00:00.000Z');
    const vehicleId = `legacy-oil-parent-${uniqueId}`;
    const oilChangeId = `legacy_${uid}_oilChange_${uniqueId}`;

    await deliverVehicleMutation(db, {
      operationId: `legacy-oil-vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid, nickname: 'Legacy oil parent', revision: 1,
        lifecycle: 'active', createdAt, updatedAt: createdAt,
      },
    });

    const create = {
      operationId: `legacy-oil-create-${uniqueId}`,
      userId: uid,
      entityType: 'oilChange' as const,
      remoteId: oilChangeId,
      operationType: 'create' as const,
      createdAt,
      baseRevision: 0,
      payload: {
        userId: uid,
        vehicleId,
        date: new Date('2026-12-26T00:00:00.000Z'),
        odometer: 65000,
        notes: 'Legacy oil history',
        createdAt,
      },
    };
    const created = await deliverOilChangeMutation(db, create);
    const createRetry = await deliverOilChangeMutation(db, create);
    const update = {
      ...create,
      operationId: `legacy-oil-update-${uniqueId}`,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, odometer: 66000 },
    };
    const updated = await deliverOilChangeMutation(db, update);
    const updateRetry = await deliverOilChangeMutation(db, update);

    let staleConflict = false;
    try {
      await deliverOilChangeMutation(db, {
        ...update,
        operationId: `legacy-oil-stale-${uniqueId}`,
        baseRevision: 1,
        payload: { ...update.payload, odometer: 1 },
      });
    } catch (error) {
      staleConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    const deletion = {
      ...create,
      operationId: `legacy-oil-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId },
    };
    const deleted = await deliverOilChangeMutation(db, deletion);
    const deleteRetry = await deliverOilChangeMutation(db, deletion);

    const deletingVehicleId = `legacy-oil-parent-deleting-${uniqueId}`;
    await deliverVehicleMutation(db, {
      operationId: `legacy-oil-parent-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: deletingVehicleId,
      operationType: 'create',
      payload: {
        userId: uid, nickname: 'Deleting legacy oil parent', revision: 1,
        lifecycle: 'active', createdAt, updatedAt: createdAt,
      },
    });
    await deliverVehicleDelete(db, {
      operationId: `legacy-oil-parent-delete-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: deletingVehicleId,
      operationType: 'delete',
      payload: null,
      baseRevision: 1,
    });
    let deletingParentConflict = false;
    try {
      await deliverOilChangeMutation(db, {
        ...create,
        operationId: `legacy-oil-under-deleting-parent-${uniqueId}`,
        remoteId: `legacy-oil-under-deleting-parent-${uniqueId}`,
        payload: { ...create.payload, vehicleId: deletingVehicleId },
      });
    } catch (error) {
      deletingParentConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    return {
      oilChangeId, created, createRetry, updated, updateRetry, staleConflict,
      deleted, deleteRetry, deletingParentConflict,
    };
  }, { uid: user.localId, uniqueId });

  const documentUrl = `${firestore}/v1/projects/${projectId}/databases/(default)/documents/oilChanges/${result.oilChangeId}`;
  const response = await request.get(documentUrl, {
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  expect(response.ok()).toBe(true);
  const document = await response.json();

  expect(result.created).toEqual({ revision: 1, alreadyApplied: false });
  expect(result.createRetry).toEqual({ revision: 1, alreadyApplied: true });
  expect(result.updated).toEqual({ revision: 2, alreadyApplied: false });
  expect(result.updateRetry).toEqual({ revision: 2, alreadyApplied: true });
  expect(result.staleConflict).toBe(true);
  expect(result.deleted).toEqual({ revision: 3, alreadyApplied: false });
  expect(result.deleteRetry).toEqual({ revision: 3, alreadyApplied: true });
  expect(result.deletingParentConflict).toBe(true);
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('3');
  expect(document.fields.odometer.integerValue).toBe('66000');
});
