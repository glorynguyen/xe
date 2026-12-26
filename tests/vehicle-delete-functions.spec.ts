import { expect, test, type APIRequestContext } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';
const FUNCTIONS_EMULATOR_URL = 'http://127.0.0.1:5001';
const CASCADE_COLLECTIONS = [
  'oilChanges',
  'maintenanceRecords',
  'reminderTypes',
  'inspectionChecklistStates',
  'inspectionLogs',
  'vehicleDocuments',
];

function documentUrl(collection: string, documentId: string) {
  return `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${documentId}`;
}

async function createOwner() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const user = await createTestUser(`vehicle-delete-${suffix}@example.com`, 'password123');
  if (!user) throw new Error('Auth Emulator must create the test account');
  return user;
}

async function seedDocument(
  request: APIRequestContext,
  collection: string,
  documentId: string,
  fields: Record<string, unknown>,
) {
  const encodedFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') encodedFields[key] = { stringValue: value };
    else if (typeof value === 'number') encodedFields[key] = { integerValue: String(value) };
    else if (typeof value === 'boolean') encodedFields[key] = { booleanValue: value };
  }

  const response = await request.patch(documentUrl(collection, documentId), {
    headers: { Authorization: 'Bearer owner' },
    data: { fields: encodedFields },
  });
  expect(response.ok(), `Could not seed ${collection}/${documentId}: ${await response.text()}`).toBe(true);
}

async function callFunction(
  request: APIRequestContext,
  idToken: string | undefined,
  name: 'reserveVehicleDelete' | 'finalizeVehicleDelete',
  data: Record<string, unknown>,
) {
  const response = await request.post(
    `${FUNCTIONS_EMULATOR_URL}/${PROJECT_ID}/us-central1/${name}`,
    {
      headers: {
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        'Content-Type': 'application/json',
      },
      data: { data },
    },
  );
  const body = await response.json();
  return { response, body };
}

test('reserves a Vehicle once, rejects stale bases and prevents operation takeover', async ({
  request,
}) => {
  const owner = await createOwner();
  const vehicleId = `reservation-${Date.now()}`;
  const operationId = `delete-op-${Date.now()}`;
  await seedDocument(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    nickname: 'Reservation test',
    revision: 7,
  });

  const first = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId,
    operationId,
    baseRevision: 7,
    uid: 'caller-supplied-uid-must-be-ignored',
  });
  expect(first.response.ok()).toBe(true);
  expect(first.body.result).toMatchObject({
    status: 'reserved',
    operationId,
    vehicleId,
    revision: 8,
  });

  const repeated = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId,
    operationId,
    baseRevision: 7,
  });
  expect(repeated.response.ok()).toBe(true);
  expect(repeated.body.result).toMatchObject({ status: 'already_reserved', revision: 8 });

  const takeover = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId,
    operationId: `${operationId}-other`,
    baseRevision: 8,
  });
  expect(takeover.response.ok()).toBe(false);
  expect(takeover.body.error.status).toBe('FAILED_PRECONDITION');

  const staleVehicleId = `stale-${Date.now()}`;
  await seedDocument(request, 'vehicles', staleVehicleId, {
    userId: owner.localId,
    nickname: 'Stale test',
    revision: 4,
  });
  const stale = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId: staleVehicleId,
    operationId: `${operationId}-stale`,
    baseRevision: 3,
  });
  expect(stale.response.ok()).toBe(false);
  expect(stale.body.error.details.reason).toBe('STALE_REVISION');

  const legacyVehicleId = `legacy-${Date.now()}`;
  await seedDocument(request, 'vehicles', legacyVehicleId, {
    userId: owner.localId,
    nickname: 'Legacy without revision or lifecycle',
  });
  const legacy = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId: legacyVehicleId,
    operationId: `${operationId}-legacy`,
    baseRevision: 0,
  });
  expect(legacy.response.ok()).toBe(true);
  expect(legacy.body.result).toMatchObject({ status: 'reserved', revision: 1 });

  const unknownVehicleId = `unknown-lifecycle-${Date.now()}`;
  await seedDocument(request, 'vehicles', unknownVehicleId, {
    userId: owner.localId,
    lifecycle: 'archived',
    revision: 0,
  });
  const unknown = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId: unknownVehicleId,
    operationId: `${operationId}-unknown`,
    baseRevision: 0,
  });
  expect(unknown.response.ok()).toBe(false);
  expect(unknown.body.error.details.reason).toBe('UNKNOWN_LIFECYCLE');

  const collisionVehicleId = `receipt-collision-${Date.now()}`;
  const collisionOperationId = `${operationId}-collision`;
  await seedDocument(request, 'vehicles', collisionVehicleId, {
    userId: owner.localId,
    lifecycle: 'active',
    revision: 0,
  });
  await seedDocument(request, 'vehicleDeleteReceipts', collisionOperationId, {
    operationId: collisionOperationId,
    userId: 'different-owner',
    vehicleId: collisionVehicleId,
  });
  const collision = await callFunction(request, owner.idToken, 'reserveVehicleDelete', {
    vehicleId: collisionVehicleId,
    operationId: collisionOperationId,
    baseRevision: 0,
  });
  expect(collision.response.ok()).toBe(false);
  expect(collision.body.error.details.reason).toBe('RECEIPT_COLLISION');

  const storedVehicle = await request.get(documentUrl('vehicles', vehicleId), {
    headers: { Authorization: 'Bearer owner' },
  });
  const stored = await storedVehicle.json();
  expect(stored.fields.revision.integerValue).toBe('8');
  expect(stored.fields.lifecycle.stringValue).toBe('deleting');
  expect(stored.fields.deleteOperationId.stringValue).toBe(operationId);
  expect(stored.fields.deleteRequestedAt.timestampValue).toBeTruthy();
});

test('finalizer checks every cascade collection, numeric legacy IDs and immutable receipts', async ({
  request,
}) => {
  const owner = await createOwner();
  const vehicleId = `finalize-${Date.now()}`;
  const operationId = `finalize-op-${Date.now()}`;
  await seedDocument(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    nickname: 'Finalize test',
    lifecycle: 'deleting',
    deleteOperationId: operationId,
    revision: 2,
  });

  for (const [index, collection] of CASCADE_COLLECTIONS.entries()) {
    const childId = `child-${index}-${Date.now()}`;
    await seedDocument(request, collection, childId, {
      userId: owner.localId,
      vehicleId,
    });

    const blocked = await callFunction(request, owner.idToken, 'finalizeVehicleDelete', {
      vehicleId,
      operationId,
    });
    expect(blocked.response.ok(), `${collection} must block finalization`).toBe(false);
    expect(blocked.body.error.details.reason).toBe('CHILDREN_REMAIN');

    const deleted = await request.delete(documentUrl(collection, childId), {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(deleted.ok()).toBe(true);
  }

  const numericVehicleId = '42';
  const numericOperationId = `numeric-op-${Date.now()}`;
  await seedDocument(request, 'vehicles', numericVehicleId, {
    userId: owner.localId,
    lifecycle: 'deleting',
    deleteOperationId: numericOperationId,
    revision: 2,
  });
  const legacyChildId = `numeric-child-${Date.now()}`;
  await seedDocument(request, 'maintenanceRecords', legacyChildId, {
    userId: owner.localId,
    vehicleId: 42,
  });
  const numericBlocked = await callFunction(
    request,
    owner.idToken,
    'finalizeVehicleDelete',
    { vehicleId: numericVehicleId, operationId: numericOperationId },
  );
  expect(numericBlocked.response.ok()).toBe(false);
  expect(numericBlocked.body.error.details.reason).toBe('CHILDREN_REMAIN');

  await request.delete(documentUrl('maintenanceRecords', legacyChildId), {
    headers: { Authorization: 'Bearer owner' },
  });
  const foreignChildId = `foreign-child-${Date.now()}`;
  await seedDocument(request, 'oilChanges', foreignChildId, {
    userId: 'another-account',
    vehicleId: numericVehicleId,
  });
  const otherVehicleChildId = `other-vehicle-child-${Date.now()}`;
  await seedDocument(request, 'maintenanceRecords', otherVehicleChildId, {
    userId: owner.localId,
    vehicleId: 'different-vehicle',
  });
  const userWideReminderId = `user-wide-reminder-${Date.now()}`;
  await seedDocument(request, 'reminderTypes', userWideReminderId, {
    userId: owner.localId,
    name: 'User-wide reminder',
  });

  const finalized = await callFunction(request, owner.idToken, 'finalizeVehicleDelete', {
    vehicleId: numericVehicleId,
    operationId: numericOperationId,
  });
  expect(finalized.response.ok()).toBe(true);
  expect(finalized.body.result).toMatchObject({ status: 'completed', vehicleId: numericVehicleId });

  const parentAfterDelete = await request.get(documentUrl('vehicles', numericVehicleId), {
    headers: { Authorization: 'Bearer owner' },
  });
  expect(parentAfterDelete.status()).toBe(404);

  const receipt = await request.get(documentUrl('vehicleDeleteReceipts', numericOperationId), {
    headers: { Authorization: 'Bearer owner' },
  });
  expect(receipt.ok()).toBe(true);
  const receiptBody = await receipt.json();
  expect(receiptBody.fields).toMatchObject({
    operationId: { stringValue: numericOperationId },
    userId: { stringValue: owner.localId },
    vehicleId: { stringValue: numericVehicleId },
  });

  for (const [collection, documentId] of [
    ['oilChanges', foreignChildId],
    ['maintenanceRecords', otherVehicleChildId],
    ['reminderTypes', userWideReminderId],
  ]) {
    const preserved = await request.get(documentUrl(collection, documentId), {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(preserved.ok(), `${collection}/${documentId} must remain outside the cascade scope`).toBe(true);
  }

  const retry = await callFunction(request, owner.idToken, 'finalizeVehicleDelete', {
    vehicleId: numericVehicleId,
    operationId: numericOperationId,
  });
  expect(retry.response.ok()).toBe(true);
  expect(retry.body.result).toMatchObject({ status: 'already_completed' });
});

test('another authenticated account cannot reserve or finalize a foreign Vehicle', async ({
  request,
}) => {
  const owner = await createOwner();
  const other = await createOwner();
  const vehicleId = `foreign-${Date.now()}`;
  const operationId = `foreign-op-${Date.now()}`;
  await seedDocument(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    lifecycle: 'active',
    revision: 1,
  });

  const reserve = await callFunction(request, other.idToken, 'reserveVehicleDelete', {
    vehicleId,
    operationId,
    baseRevision: 1,
  });
  expect(reserve.response.ok()).toBe(false);
  expect(reserve.body.error.status).toBe('PERMISSION_DENIED');

  const finalize = await callFunction(request, other.idToken, 'finalizeVehicleDelete', {
    vehicleId,
    operationId,
  });
  expect(finalize.response.ok()).toBe(false);
  expect(finalize.body.error.status).toBe('PERMISSION_DENIED');
});

test('callable rejects unauthenticated requests', async ({ request }) => {
  const response = await callFunction(request, undefined, 'reserveVehicleDelete', {
    vehicleId: 'any-vehicle',
    operationId: 'unauthenticated-operation',
    baseRevision: 0,
  });
  expect(response.response.ok()).toBe(false);
  expect(response.body.error.status).toBe('UNAUTHENTICATED');
});

test('Firestore Vehicle provider drains the remote cascade through the callable contract', async ({
  page,
  request,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Run the callable SDK integration once in Chromium');

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `vehicle-delete-client-${suffix}@example.com`;
  const password = 'password123';
  const owner = await createTestUser(email, password);
  if (!owner) throw new Error('Auth Emulator must create the test account');

  const vehicleId = `client-cascade-${suffix}`;
  await seedDocument(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    nickname: 'Callable client cascade',
    lifecycle: 'active',
    revision: 6,
  });

  const childIds = CASCADE_COLLECTIONS.map((collection) => ({
    collection,
    id: `client-child-${collection}-${suffix}`,
  }));
  for (const child of childIds) {
    await seedDocument(request, child.collection, child.id, {
      userId: owner.localId,
      vehicleId,
      name: 'Vehicle-scoped test child',
    });
  }

  await page.goto('/robots.txt');
  await page.addInitScript((uid: string) => {
    window.localStorage.setItem(`migration_completed_${uid}`, 'true');
  }, owner.localId);
  await signInTestUser(page, email, password);
  await page.goto('/');

  await page.evaluate(
    async ({ uid, remoteVehicleId }) => {
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      const { onAuthStateChanged } = await import('firebase/auth');
      await new Promise<void>((resolve, reject) => {
        let unsubscribe = () => {};
        unsubscribe = onAuthStateChanged(auth, (user) => {
          unsubscribe();
          if (user?.uid !== uid) {
            reject(new Error('Firebase Auth did not restore the expected Emulator user'));
            return;
          }
          resolve();
        }, reject);
      });

      const { FirestoreVehicleProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/FirestoreVehicleProvider.ts'
      );
      await new FirestoreVehicleProvider(uid).deleteVehicle(remoteVehicleId);
    },
    { uid: owner.localId, remoteVehicleId: vehicleId },
  );

  const parent = await request.get(documentUrl('vehicles', vehicleId), {
    headers: { Authorization: 'Bearer owner' },
  });
  expect(parent.status()).toBe(404);

  for (const child of childIds) {
    const response = await request.get(documentUrl(child.collection, child.id), {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(response.status(), `${child.collection}/${child.id} should be drained`).toBe(404);
  }
});
