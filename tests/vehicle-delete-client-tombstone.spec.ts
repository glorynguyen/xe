import { expect, test, type APIRequestContext } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const CASCADE_COLLECTIONS = [
  'oilChanges',
  'maintenanceRecords',
  'reminderTypes',
  'inspectionChecklistStates',
  'inspectionLogs',
  'vehicleDocuments',
];

const documentUrl = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

async function seed(
  request: APIRequestContext,
  collection: string,
  id: string,
  fields: Record<string, unknown>,
) {
  const encoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') encoded[key] = { stringValue: value };
    else if (typeof value === 'number') encoded[key] = { integerValue: String(value) };
  }
  const response = await request.patch(documentUrl(collection, id), {
    headers: { Authorization: 'Bearer owner' },
    data: { fields: encoded },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test('client cascade fences child writes and retains a resumable Vehicle tombstone', async ({
  page,
  request,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Run the Firebase SDK integration once in Chromium');

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `vehicle-tombstone-${suffix}@example.com`;
  const password = 'password123';
  const owner = await createTestUser(email, password);
  if (!owner) throw new Error('Auth Emulator must create the test account');

  const vehicleId = `vehicle-${suffix}`;
  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    nickname: 'Client tombstone test',
    revision: 1,
    lifecycle: 'active',
  });

  const childIds: Array<{ collection: string; id: string }> = [];
  for (const collection of CASCADE_COLLECTIONS) {
    const id = `child-${collection}-${suffix}`;
    await seed(request, collection, id, {
      userId: owner.localId,
      vehicleId,
      name: 'Vehicle child',
    });
    childIds.push({ collection, id });
  }

  const userWideReminderId = `user-wide-${suffix}`;
  await seed(request, 'reminderTypes', userWideReminderId, {
    userId: owner.localId,
    name: 'User-wide reminder',
  });

  await page.goto('/robots.txt');
  await page.addInitScript((uid: string) => {
    window.localStorage.setItem(`migration_completed_${uid}`, 'true');
  }, owner.localId);
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');

  await page.evaluate(
    async ({ uid, remoteVehicleId }) => {
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      const deadline = Date.now() + 5000;
      while (!auth.currentUser && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (auth.currentUser?.uid !== uid) {
        throw new Error('Firebase Auth did not restore the expected Emulator user');
      }
      const { FirestoreVehicleProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/FirestoreVehicleProvider.ts'
      );
      await new FirestoreVehicleProvider(uid).deleteVehicle(remoteVehicleId);
    },
    { uid: signedIn.localId, remoteVehicleId: vehicleId },
  );

  const authHeaders = { Authorization: `Bearer ${signedIn.idToken}` };
  const parentResponse = await request.get(documentUrl('vehicles', vehicleId), {
    headers: authHeaders,
  });
  expect(parentResponse.ok()).toBe(true);
  const parent = await parentResponse.json();
  expect(parent.fields.lifecycle.stringValue).toBe('deleting');
  expect(parent.fields.deleteOperationId.stringValue).toBeTruthy();
  expect(parent.fields.deleteRequestedAt.timestampValue).toBeTruthy();
  expect(parent.fields.revision.integerValue).toBe('2');

  for (const child of childIds) {
    // Use Emulator owner credentials to distinguish a missing document (404)
    // from Rules intentionally denying the signed-in user's read of a missing row (403).
    const response = await request.get(documentUrl(child.collection, child.id), {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(response.status(), `${child.collection}/${child.id} should be drained`).toBe(404);
  }

  const preservedReminder = await request.get(
    documentUrl('reminderTypes', userWideReminderId),
    { headers: authHeaders },
  );
  expect(preservedReminder.ok(), 'user-wide reminder types are outside a Vehicle cascade').toBe(true);

  const lateChild = await request.patch(documentUrl('maintenanceRecords', `late-${suffix}`), {
    headers: authHeaders,
    data: {
      fields: {
        userId: { stringValue: signedIn.localId },
        vehicleId: { stringValue: vehicleId },
      },
    },
  });
  expect(lateChild.status()).toBe(403);

  const parentDelete = await request.delete(documentUrl('vehicles', vehicleId), {
    headers: authHeaders,
  });
  expect(parentDelete.status()).toBe(403);
});
