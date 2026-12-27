import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Reminder Type outbox adapter replays user-wide and Vehicle-scoped create/update/delete', async ({
  page,
}) => {
  const uniqueId = Date.now().toString();
  const email = `reminder-type-outbox-${uniqueId}@example.com`;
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
      { doc, getDoc },
      { deliverVehicleMutation },
      { deliverReminderTypeMutation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import('firebase/firestore'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/reminderTypeOutboxAdapter.ts'),
    ]);

    const vehicleId = `reminder-type-parent-${uniqueId}`;
    const scopedTypeId = `reminder-type-scoped-${uniqueId}`;
    const globalTypeId = `reminder-type-global-${uniqueId}`;
    const createdAt = new Date('2026-12-27T10:00:00.000Z');

    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Reminder Type parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const create = {
      operationId: `reminder-create-${uniqueId}`,
      userId: uid,
      entityType: 'reminderType' as const,
      remoteId: scopedTypeId,
      operationType: 'create' as const,
      createdAt,
      payload: {
        userId: uid,
        name: 'Brake Fluid',
        icon: '🛠️',
        isCustom: true,
        vehicleId,
        defaultIntervalKm: 30000,
      },
    };
    const created = await deliverReminderTypeMutation(db, create);
    const createRetry = await deliverReminderTypeMutation(db, create);

    const update = {
      ...create,
      operationId: `reminder-update-${uniqueId}`,
      operationType: 'update' as const,
      payload: { ...create.payload, name: 'Brake Fluid Service' },
    };
    const updated = await deliverReminderTypeMutation(db, update);
    const updateRetry = await deliverReminderTypeMutation(db, update);

    let occupiedIdConflict = false;
    try {
      await deliverReminderTypeMutation(db, {
        ...create,
        operationId: `different-create-${uniqueId}`,
      });
    } catch (error) {
      occupiedIdConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    const globalCreate = {
      ...create,
      operationId: `global-create-${uniqueId}`,
      remoteId: globalTypeId,
      payload: {
        userId: uid,
        name: 'General Service',
        isCustom: true,
      },
    };
    const globalCreated = await deliverReminderTypeMutation(db, globalCreate);

    const deletion = {
      ...create,
      operationId: `reminder-delete-${uniqueId}`,
      operationType: 'delete' as const,
      payload: { vehicleId },
    };
    const deleted = await deliverReminderTypeMutation(db, deletion);
    const deleteRetry = await deliverReminderTypeMutation(db, deletion);

    const scopedSnapshot = await getDoc(doc(db, 'reminderTypes', scopedTypeId));
    const globalSnapshot = await getDoc(doc(db, 'reminderTypes', globalTypeId));
    return {
      created,
      createRetry,
      updated,
      updateRetry,
      occupiedIdConflict,
      globalCreated,
      deleted,
      deleteRetry,
      scopedExists: scopedSnapshot.exists(),
      globalExists: globalSnapshot.exists(),
      globalName: globalSnapshot.data()?.name,
    };
  }, { uid: user.localId, uniqueId });

  expect(result.created).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.createRetry).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.updated).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.updateRetry).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.occupiedIdConflict).toBe(true);
  expect(result.globalCreated).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.deleted).toEqual({ status: 'acknowledged', alreadyApplied: false });
  expect(result.deleteRetry).toEqual({ status: 'acknowledged', alreadyApplied: true });
  expect(result.scopedExists).toBe(false);
  expect(result.globalExists).toBe(true);
  expect(result.globalName).toBe('General Service');
});
