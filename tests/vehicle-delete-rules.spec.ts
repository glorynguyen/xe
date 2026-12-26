import { expect, test, type APIRequestContext } from '@playwright/test';
import { createTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const url = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

async function createOwner() {
  const user = await createTestUser(`vehicle-rules-${Date.now()}-${Math.random()}@example.com`, 'password123');
  if (!user) throw new Error('Auth Emulator must create the test account');
  return user;
}

async function seed(request: APIRequestContext, collection: string, id: string, fields: Record<string, unknown>) {
  const encoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') encoded[key] = { stringValue: value };
    else if (typeof value === 'number') encoded[key] = { integerValue: String(value) };
    else if (typeof value === 'boolean') encoded[key] = { booleanValue: value };
  }
  const response = await request.patch(url(collection, id), {
    headers: { Authorization: 'Bearer owner' },
    data: { fields: encoded },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test('Vehicle delete fence blocks parent deletion and vehicle-bound writes after reservation', async ({ request }) => {
  const owner = await createOwner();
  const vehicleId = `fence-${Date.now()}`;
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId, revision: 2, lifecycle: 'deleting', deleteOperationId: 'delete-op',
  });

  const parentDelete = await request.delete(url('vehicles', vehicleId), { headers: auth });
  expect(parentDelete.status()).toBe(403);

  for (const collection of ['oilChanges', 'maintenanceRecords', 'inspectionChecklistStates', 'inspectionLogs', 'vehicleDocuments']) {
    const create = await request.patch(url(collection, `new-${collection}`), {
      headers: auth,
      data: { fields: {
        userId: { stringValue: owner.localId },
        vehicleId: { stringValue: vehicleId },
      } },
    });
    expect(create.status(), collection).toBe(403);
  }

  const scopedReminder = await request.patch(url('reminderTypes', 'scoped-reminder'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: vehicleId },
      name: { stringValue: 'Scoped' },
    } },
  });
  expect(scopedReminder.status()).toBe(403);

  const userWideReminder = await request.patch(url('reminderTypes', 'user-wide-reminder'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      name: { stringValue: 'User wide' },
    } },
  });
  expect(userWideReminder.ok()).toBe(true);

  const mutateFence = await request.patch(url('vehicles', vehicleId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      revision: { integerValue: '3' },
      lifecycle: { stringValue: 'active' },
      deleteOperationId: { stringValue: 'delete-op' },
    } },
  });
  expect(mutateFence.status()).toBe(403);

  const preserveFence = await request.patch(url('vehicles', vehicleId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      revision: { integerValue: '3' },
      lifecycle: { stringValue: 'deleting' },
      deleteOperationId: { stringValue: 'delete-op' },
    } },
  });
  expect(preserveFence.status()).toBe(403);
});

test('active parent permits valid child writes; deleting parent still permits owner child deletes', async ({ request }) => {
  const owner = await createOwner();
  const vehicleId = `active-${Date.now()}`;
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  await seed(request, 'vehicles', vehicleId, { userId: owner.localId, revision: 1, lifecycle: 'active' });

  const childId = `child-${Date.now()}`;
  const create = await request.patch(url('maintenanceRecords', childId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: vehicleId },
    } },
  });
  expect(create.ok()).toBe(true);

  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId, revision: 2, lifecycle: 'deleting', deleteOperationId: 'delete-op',
  });
  const blockedUpdate = await request.patch(url('maintenanceRecords', childId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: vehicleId },
      note: { stringValue: 'must be blocked after reservation' },
    } },
  });
  expect(blockedUpdate.status()).toBe(403);

  const childDelete = await request.delete(url('maintenanceRecords', childId), { headers: auth });
  expect(childDelete.ok()).toBe(true);

  const missingParentChild = await request.patch(url('maintenanceRecords', 'missing-parent-child'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: 'does-not-exist' },
    } },
  });
  expect(missingParentChild.status()).toBe(403);

  const numericLegacyUpdate = await request.patch(url('maintenanceRecords', 'legacy-numeric'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { integerValue: '1' },
    } },
  });
  expect(numericLegacyUpdate.status()).toBe(403);
});
