import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const documentUrl = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

test('Maintenance Records use revisioned writes and immutable receipts under Firestore Rules', async ({ page, request }) => {
  const uniqueId = Date.now().toString();
  const email = `maintenance-revision-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const recordId = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      { deliverVehicleMutation },
      { IndexedDBVehicleProvider },
      { syncIdentityMapTable, syncOutboxTable },
      { FirestoreMaintenanceRecordProvider },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/providers/FirestoreMaintenanceRecordProvider.ts'),
    ]);

    const now = new Date('2026-12-27T10:00:00.000Z');
    // Create the parent through the account-scoped local provider so the test
    // exercises the same verified local/remote identity contract as production.
    const localVehicleProvider = new IndexedDBVehicleProvider(uid);
    const vehicleId = await localVehicleProvider.addVehicle({
      nickname: 'Maintenance parent',
      model: 'Test model',
      year: 2026,
      reminderIntervals: {},
    });
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([uid, 'vehicle', vehicleId])
      .first();
    if (!identity) throw new Error('Vehicle creation must persist a verified identity mapping.');
    const createOperation = await syncOutboxTable
      .where('remoteId')
      .equals(identity.remoteId)
      .first();
    if (!createOperation) throw new Error('Vehicle creation must enqueue a cloud create operation.');
    await deliverVehicleMutation(db, {
      ...createOperation,
      entityType: 'vehicle',
      operationType: 'create',
      payload: createOperation.payload ?? {},
    });

    const provider = new FirestoreMaintenanceRecordProvider(uid);
    await provider.addMaintenanceRecord({
      vehicleId,
      reminderTypeId: 'oil-change',
      date: now,
      odometer: 65000,
      cost: 120,
    });
    const recordId = await new Promise<string>((resolve) => {
      let unsubscribe = () => {};
      unsubscribe = provider.getMaintenanceRecords((records) => {
        const created = records.find((item) => item.vehicleId === vehicleId);
        if (created) {
          unsubscribe();
          resolve(created.id);
        }
      }, vehicleId);
    });

    await provider.updateMaintenanceRecord(recordId, { odometer: 66000 });
    const updatedRecords = await new Promise<Array<{ id: string; revision?: number; odometer: number }>>((resolve) => {
      let unsubscribe = () => {};
      unsubscribe = provider.getMaintenanceRecords((records) => {
        if (records.some((item) => item.id === recordId && item.revision === 2)) {
          unsubscribe();
          resolve(records);
        }
      }, vehicleId);
    });
    const updated = updatedRecords.find((item) => item.id === recordId);
    if (updated?.revision !== 2 || updated.odometer !== 66000) {
      throw new Error('Update did not increment the revision.');
    }

    return recordId;
  }, { uid: user.localId, uniqueId });

  const authHeaders = { Authorization: `Bearer ${user.idToken}` };
  const tamperResponse = await request.patch(
    `${documentUrl('maintenanceRecords', recordId)}?updateMask.fieldPaths=createOperationId&updateMask.fieldPaths=revision&updateMask.fieldPaths=lastMutationOperationId&updateMask.fieldPaths=lastMutationRevision`,
    {
      headers: authHeaders,
      data: { fields: {
        createOperationId: { stringValue: 'tampered-create-receipt' },
        revision: { integerValue: '3' },
        lastMutationOperationId: { stringValue: 'tampered-operation' },
        lastMutationRevision: { integerValue: '3' },
      } },
    },
  );
  expect(tamperResponse.status()).toBe(403);

  await page.evaluate(async ({ id, uid }) => {
    const { FirestoreMaintenanceRecordProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/FirestoreMaintenanceRecordProvider.ts'
    );
    const provider = new FirestoreMaintenanceRecordProvider(uid);
    await provider.deleteMaintenanceRecord(id);
  }, { id: recordId, uid: user.localId });

  const response = await request.get(documentUrl('maintenanceRecords', recordId), {
    headers: authHeaders,
  });
  expect(response.ok()).toBe(true);
  const document = await response.json();
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('3');
});
