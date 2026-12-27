import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const documentUrl = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

test('Maintenance Record outbox adapter replays revisioned create, update, and tombstone delete', async ({
  page,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `maintenance-outbox-${uniqueId}@example.com`;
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
      { deliverMaintenanceRecordMutation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/maintenanceRecordOutboxAdapter.ts'),
    ]);

    const vehicleId = `maintenance-outbox-parent-${uniqueId}`;
    const recordId = `maintenance-outbox-record-${uniqueId}`;
    const createdAt = new Date('2026-12-27T10:00:00.000Z');
    const date = new Date('2026-12-20T00:00:00.000Z');

    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Maintenance outbox parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const create = {
      operationId: `maintenance-create-${uniqueId}`,
      userId: uid,
      entityType: 'maintenanceRecord' as const,
      remoteId: recordId,
      operationType: 'create' as const,
      createdAt,
      payload: {
        userId: uid,
        vehicleId,
        reminderTypeId: 'oil-change',
        date,
        odometer: 52000,
        cost: 120,
        notes: 'Outbox create',
        createdAt,
      },
    };
    const created = await deliverMaintenanceRecordMutation(db, create);
    const createRetry = await deliverMaintenanceRecordMutation(db, create);

    const update = {
      ...create,
      operationId: `maintenance-update-${uniqueId}`,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, odometer: 53000, notes: 'Outbox update' },
    };
    const updated = await deliverMaintenanceRecordMutation(db, update);
    const updateRetry = await deliverMaintenanceRecordMutation(db, update);

    let staleConflict = false;
    try {
      await deliverMaintenanceRecordMutation(db, {
        ...update,
        operationId: `maintenance-stale-update-${uniqueId}`,
        payload: { ...update.payload, odometer: 54000 },
      });
    } catch (error) {
      staleConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    const deletion = {
      ...create,
      operationId: `maintenance-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId },
    };
    const deleted = await deliverMaintenanceRecordMutation(db, deletion);
    const deleteRetry = await deliverMaintenanceRecordMutation(db, deletion);

    return {
      vehicleId,
      recordId,
      created,
      createRetry,
      updated,
      updateRetry,
      staleConflict,
      deleted,
      deleteRetry,
    };
  }, { uid: user.localId, uniqueId });

  expect(result.created).toEqual({
    status: 'acknowledged',
    revision: 1,
    alreadyApplied: false,
  });
  expect(result.createRetry).toEqual({
    status: 'acknowledged',
    revision: 1,
    alreadyApplied: true,
  });
  expect(result.updated).toEqual({
    status: 'acknowledged',
    revision: 2,
    alreadyApplied: false,
  });
  expect(result.updateRetry).toEqual({
    status: 'acknowledged',
    revision: 2,
    alreadyApplied: true,
  });
  expect(result.staleConflict).toBe(true);
  expect(result.deleted).toEqual({
    status: 'acknowledged',
    revision: 3,
    alreadyApplied: false,
  });
  expect(result.deleteRetry).toEqual({
    status: 'acknowledged',
    revision: 3,
    alreadyApplied: true,
  });

  const response = await request.get(documentUrl('maintenanceRecords', result.recordId), {
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  expect(response.ok()).toBe(true);
  const document = await response.json();
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('3');
  expect(document.fields.lastMutationOperationId.stringValue).toBe(
    `maintenance-delete-${uniqueId}`,
  );
});
