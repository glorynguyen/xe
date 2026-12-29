import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const CHILD_COLLECTIONS = [
  'oilChanges',
  'maintenanceRecords',
  'reminderTypes',
  'inspectionChecklistStates',
  'inspectionLogs',
  'vehicleDocuments',
  'fuelRecords',
  'parts',
] as const;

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
    else if (typeof value === 'boolean') encoded[key] = { booleanValue: value };
  }
  const response = await request.patch(documentUrl(collection, id), {
    headers: { Authorization: 'Bearer owner' },
    data: { fields: encoded },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function expectMissing(request: APIRequestContext, collection: string, id: string) {
  const response = await request.get(documentUrl(collection, id), {
    headers: { Authorization: 'Bearer owner' },
  });
  expect(response.status(), `${collection}/${id} must be drained`).toBe(404);
}

test('Vehicle deletion drains every owner-scoped child, preserves foreign and user-wide rows, and fences late child creates', async ({
  page,
  request,
}) => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `vehicle-cascade-adversarial-${suffix}@example.com`;
  const password = 'password123';
  const owner = await createTestUser(email, password);
  if (!owner) throw new Error('Auth Emulator must create the test account');

  const vehicleId = `vehicle-${suffix}`;
  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    nickname: 'Adversarial cascade',
    revision: 1,
    lifecycle: 'active',
  });

  const ownedIds = new Map<string, string>();
  const foreignIds = new Map<string, string>();
  for (const collection of CHILD_COLLECTIONS) {
    const ownedId = `owned-${collection}-${suffix}`;
    const foreignId = `foreign-${collection}-${suffix}`;
    const childFields = { userId: owner.localId, vehicleId, name: 'child' };
    await seed(request, collection, ownedId, childFields);
    await seed(request, collection, foreignId, {
      ...childFields,
      userId: 'another-account',
    });
    ownedIds.set(collection, ownedId);
    foreignIds.set(collection, foreignId);
  }

  const userWideReminderId = `user-wide-reminder-${suffix}`;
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

  await page.evaluate(async ({ uid, remoteVehicleId }) => {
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
  }, { uid: signedIn.localId, remoteVehicleId: vehicleId });

  const authHeaders = { Authorization: `Bearer ${signedIn.idToken}` };
  const parentResponse = await request.get(documentUrl('vehicles', vehicleId), { headers: authHeaders });
  expect(parentResponse.ok()).toBe(true);
  const parent = await parentResponse.json();
  expect(parent.fields.lifecycle.stringValue).toBe('deleting');

  for (const collection of CHILD_COLLECTIONS) {
    await expectMissing(request, collection, ownedIds.get(collection)!);

    // A Vehicle cascade is owner-scoped: another account's coincident vehicleId
    // must never be deleted as collateral damage.
    const foreign = await request.get(documentUrl(collection, foreignIds.get(collection)!), {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(foreign.status(), `foreign ${collection} row must survive`).toBe(200);
  }

  const userWideReminder = await request.get(documentUrl('reminderTypes', userWideReminderId), {
    headers: authHeaders,
  });
  expect(userWideReminder.ok(), 'user-wide reminders are outside the Vehicle cascade').toBe(true);

  // Once the parent is reserved as deleting, every child collection must reject
  // a late create. The request is intentionally issued after the drain completes,
  // representing a delayed client request or stale worker.
  for (const collection of CHILD_COLLECTIONS) {
    const response = await request.patch(documentUrl(collection, `late-${collection}-${suffix}`), {
      headers: authHeaders,
      data: {
        fields: {
          userId: { stringValue: signedIn.localId },
          vehicleId: { stringValue: vehicleId },
          name: { stringValue: 'late child must be rejected' },
          ...(['oilChanges', 'fuelRecords', 'parts'].includes(collection) ? {
            revision: { integerValue: '1' },
            createOperationId: { stringValue: `late-create-${collection}-${suffix}` },
            lastMutationOperationId: { stringValue: `late-create-${collection}-${suffix}` },
            lastMutationRevision: { integerValue: '1' },
            isDeleted: { booleanValue: false },
          } : {}),
        },
      },
    });
    expect(response.status(), `late create in ${collection} must be fenced`).toBe(403);
  }

  const parentDelete = await request.delete(documentUrl('vehicles', vehicleId), { headers: authHeaders });
  expect(parentDelete.status()).toBe(403);
});
