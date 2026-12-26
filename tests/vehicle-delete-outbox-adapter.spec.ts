import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('Vehicle delete outbox replay reuses its tombstone ID and drains scoped children', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Run the Firebase SDK integration once in Chromium');

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `vehicle-delete-outbox-${suffix}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');

  await page.goto('/robots.txt');
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');

  const result = await page.evaluate(async ({ uid, suffix }) => {
    const [{ db }, { deliverVehicleDelete }, firestore] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleDeleteOutboxAdapter.ts'),
      import('firebase/firestore'),
    ]);
    const { collection, doc, getDoc, getDocs, query, setDoc, where } = firestore;
    const remoteId = `vehicle-delete-${suffix}`;
    const operationId = `persisted-delete-${suffix}`;
    const childCollections = [
      'oilChanges',
      'maintenanceRecords',
      'reminderTypes',
      'inspectionChecklistStates',
      'inspectionLogs',
      'vehicleDocuments',
    ];
    await setDoc(doc(db, 'vehicles', remoteId), {
      userId: uid,
      nickname: 'Delete outbox vehicle',
      revision: 7,
      lifecycle: 'active',
    });
    for (const collectionName of childCollections) {
      await setDoc(doc(db, collectionName, `child-${collectionName}-${suffix}`), {
        userId: uid,
        vehicleId: remoteId,
        name: 'Vehicle child',
      });
    }
    const userWideReminderId = `user-wide-${suffix}`;
    await setDoc(doc(db, 'reminderTypes', userWideReminderId), {
      userId: uid,
      name: 'User-wide reminder',
      isCustom: true,
    });

    const operation = {
      operationId,
      userId: uid,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'delete' as const,
      payload: null,
      baseRevision: 7,
    };
    const first = await deliverVehicleDelete(db, operation);
    const retry = await deliverVehicleDelete(db, operation);

    let differentOperationRejected = false;
    try {
      await deliverVehicleDelete(db, { ...operation, operationId: `different-${operationId}` });
    } catch {
      differentOperationRejected = true;
    }

    const parent = (await getDoc(doc(db, 'vehicles', remoteId))).data();
    const remainingCounts = await Promise.all(
      childCollections.map(async (collectionName) => {
        const snapshot = await getDocs(
          query(
            collection(db, collectionName),
            where('userId', '==', uid),
            where('vehicleId', '==', remoteId),
          ),
        );
        return snapshot.size;
      }),
    );
    const userWideReminder = await getDoc(doc(db, 'reminderTypes', userWideReminderId));

    return {
      first,
      retry,
      differentOperationRejected,
      parent: {
        lifecycle: parent?.lifecycle,
        deleteOperationId: parent?.deleteOperationId,
        revision: parent?.revision,
      },
      remainingCounts,
      userWideReminderExists: userWideReminder.exists(),
    };
  }, { uid: signedIn.localId, suffix });

  expect(result.first).toEqual({
    status: 'acknowledged',
    revision: 8,
    alreadyApplied: false,
  });
  expect(result.retry).toEqual({
    status: 'acknowledged',
    revision: 8,
    alreadyApplied: true,
  });
  expect(result.differentOperationRejected).toBe(true);
  expect(result.parent).toEqual({
    lifecycle: 'deleting',
    deleteOperationId: `persisted-delete-${suffix}`,
    revision: 8,
  });
  expect(result.remainingCounts).toEqual([0, 0, 0, 0, 0, 0]);
  expect(result.userWideReminderExists).toBe(true);
});
