import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Parts adapter enforces revision conflicts, idempotent receipts and account-wide inventory', async ({
  page,
  request,
}) => {
  const projectId = 'demo-test-project';
  const firestore = 'http://127.0.0.1:8081';
  const uniqueId = Date.now().toString();
  const email = `parts-outbox-${uniqueId}@example.com`;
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
      { deliverPartMutation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleDeleteOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/partOutboxAdapter.ts'),
    ]);
    const createdAt = new Date('2026-12-27T10:00:00.000Z');
    const vehicleId = `parts-parent-${uniqueId}`;
    const partId = `parts-item-${uniqueId}`;
    await deliverVehicleMutation(db, {
      operationId: `parts-vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Parts parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const create = {
      operationId: `part-create-${uniqueId}`,
      userId: uid,
      entityType: 'part' as const,
      remoteId: partId,
      operationType: 'create' as const,
      createdAt,
      baseRevision: 0,
      payload: {
        userId: uid,
        vehicleId,
        name: 'Air filter',
        quantity: 4,
        minQuantity: 1,
        cost: 20,
        createdAt,
        updatedAt: createdAt,
      },
    };
    const created = await deliverPartMutation(db, create);
    const createRetry = await deliverPartMutation(db, create);

    const update = {
      ...create,
      operationId: `part-update-${uniqueId}`,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, quantity: 6, updatedAt: new Date('2026-12-28T10:00:00.000Z') },
    };
    const updated = await deliverPartMutation(db, update);
    const updateRetry = await deliverPartMutation(db, update);

    let staleConflict = false;
    try {
      await deliverPartMutation(db, {
        ...update,
        operationId: `part-stale-update-${uniqueId}`,
        baseRevision: 1,
        payload: { ...update.payload, quantity: 2 },
      });
    } catch (error) {
      staleConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    const deletion = {
      ...create,
      operationId: `part-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId },
    };
    const deleted = await deliverPartMutation(db, deletion);
    const deleteRetry = await deliverPartMutation(db, deletion);

    const accountWideId = `parts-account-wide-${uniqueId}`;
    const accountWideCreate = {
      ...create,
      operationId: `part-account-wide-create-${uniqueId}`,
      remoteId: accountWideId,
      payload: {
        userId: uid,
        name: 'Universal fuse',
        quantity: 2,
        createdAt,
        updatedAt: createdAt,
      },
    };
    const accountWideCreated = await deliverPartMutation(db, accountWideCreate);
    const accountWideDeleted = await deliverPartMutation(db, {
      ...accountWideCreate,
      operationId: `part-account-wide-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 1,
      payload: {},
    });

    const deletingVehicleId = `parts-parent-deleting-${uniqueId}`;
    await deliverVehicleMutation(db, {
      operationId: `parts-parent-create-deleting-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: deletingVehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Deleting Parts parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });
    await deliverVehicleDelete(db, {
      operationId: `parts-parent-delete-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: deletingVehicleId,
      operationType: 'delete',
      payload: null,
      baseRevision: 1,
    });
    let deletingParentConflict = false;
    try {
      await deliverPartMutation(db, {
        ...create,
        operationId: `part-under-deleting-parent-${uniqueId}`,
        remoteId: `part-under-deleting-parent-${uniqueId}`,
        payload: { ...create.payload, vehicleId: deletingVehicleId },
      });
    } catch (error) {
      deletingParentConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    return {
      partId, created, createRetry, updated, updateRetry, staleConflict,
      deleted, deleteRetry, accountWideCreated, accountWideDeleted, deletingParentConflict,
    };
  }, { uid: user.localId, uniqueId });

  const documentUrl = `${firestore}/v1/projects/${projectId}/databases/(default)/documents/parts/${result.partId}`;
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
  expect(result.accountWideCreated).toEqual({ revision: 1, alreadyApplied: false });
  expect(result.accountWideDeleted).toEqual({ revision: 2, alreadyApplied: false });
  expect(result.deletingParentConflict).toBe(true);
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('3');
  expect(document.fields.lastMutationOperationId.stringValue).toContain('part-delete-');
});
