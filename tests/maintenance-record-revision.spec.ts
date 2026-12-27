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
      { FirestoreMaintenanceRecordProvider },
      { collection, getDocs, query, where, updateDoc, doc },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/providers/FirestoreMaintenanceRecordProvider.ts'),
      import(/* @vite-ignore */ 'firebase/firestore'),
    ]);

    const vehicleId = `maintenance-parent-${uniqueId}`;
    const now = new Date('2026-12-27T10:00:00.000Z');
    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Maintenance parent',
        revision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      },
    });

    const provider = new FirestoreMaintenanceRecordProvider(uid);
    await provider.addMaintenanceRecord({
      vehicleId,
      reminderTypeId: 'oil-change',
      date: now,
      odometer: 65000,
      cost: 120,
    });
    const records = await getDocs(query(
      collection(db, 'maintenanceRecords'),
      where('userId', '==', uid),
      where('vehicleId', '==', vehicleId),
    ));
    if (records.size !== 1) throw new Error(`Expected one record, got ${records.size}`);
    const record = records.docs[0];
    const created = record.data();
    if (created.revision !== 1 || !created.createOperationId) {
      throw new Error('Create did not persist revision 1 and its receipt.');
    }

    await provider.updateMaintenanceRecord(record.id, { odometer: 66000 });
    const updated = (await getDocs(query(
      collection(db, 'maintenanceRecords'),
      where('userId', '==', uid),
      where('vehicleId', '==', vehicleId),
    ))).docs[0].data();
    if (updated.revision !== 2 || updated.odometer !== 66000) {
      throw new Error('Update did not increment the revision.');
    }

    let receiptMutationDenied = false;
    try {
      await updateDoc(doc(db, 'maintenanceRecords', record.id), {
        createOperationId: 'tampered-create-receipt',
      });
    } catch {
      receiptMutationDenied = true;
    }
    if (!receiptMutationDenied) throw new Error('Firestore Rules allowed create receipt mutation.');

    await provider.deleteMaintenanceRecord(record.id);
    const deleted = (await getDocs(query(
      collection(db, 'maintenanceRecords'),
      where('userId', '==', uid),
      where('vehicleId', '==', vehicleId),
    ))).docs[0].data();
    if (deleted.isDeleted !== true || deleted.revision !== 3) {
      throw new Error('Delete did not persist a revisioned tombstone.');
    }
    return record.id;
  }, { uid: user.localId, uniqueId });

  const response = await request.get(documentUrl('maintenanceRecords', recordId), {
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  expect(response.ok()).toBe(true);
  const document = await response.json();
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('3');
});
