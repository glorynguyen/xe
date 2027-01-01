import { expect, test, type APIRequestContext } from '@playwright/test';
import { createTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const documentUrl = (id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/inspectionLogs/${id}`;

async function seedLog(
  request: APIRequestContext,
  id: string,
  userId: string,
  vehicleId: string,
) {
  const response = await request.patch(documentUrl(id), {
    headers: { Authorization: 'Bearer owner' },
    data: {
      fields: {
        userId: { stringValue: userId },
        vehicleId: { stringValue: vehicleId },
        vehicleName: { stringValue: 'Inspection rules test' },
        itemCount: { integerValue: '2' },
        totalItems: { integerValue: '14' },
        date: { timestampValue: '2026-12-26T00:00:00.000Z' },
      },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function runQuery(request: APIRequestContext, token: string, userId?: string) {
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: 'inspectionLogs' }],
    orderBy: [{ field: { fieldPath: 'date' }, direction: 'DESCENDING' }],
  };
  if (userId) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: 'userId' },
        op: 'EQUAL',
        value: { stringValue: userId },
      },
    };
  }
  return request.post(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      headers: { Authorization: `Bearer ${token}` },
      data: { structuredQuery },
    },
  );
}

test('Inspection logs allow owner-scoped list queries and deny unscoped queries', async ({ request }) => {
  const owner = await createTestUser(`inspection-rules-owner-${Date.now()}@example.com`, 'password123');
  const other = await createTestUser(`inspection-rules-other-${Date.now()}@example.com`, 'password123');
  if (!owner || !other) throw new Error('Auth Emulator must create test accounts');

  await seedLog(request, `inspection-own-${Date.now()}`, owner.localId, 'vehicle-own');
  await seedLog(request, `inspection-other-${Date.now()}`, other.localId, 'vehicle-other');

  const scoped = await runQuery(request, owner.idToken, owner.localId);
  const ownRows = await scoped.json();
  expect(scoped.ok(), JSON.stringify(ownRows)).toBe(true);
  expect(ownRows).toHaveLength(1);
  expect(ownRows[0].document.fields.userId.stringValue).toBe(owner.localId);

  const unscoped = await runQuery(request, owner.idToken);
  expect(unscoped.status()).toBe(403);

  const foreignScoped = await runQuery(request, owner.idToken, other.localId);
  expect(foreignScoped.status()).toBe(403);
});

test('authenticated users can probe missing Inspection IDs but cannot read another owner\'s records', async ({ request }) => {
  const owner = await createTestUser(`inspection-get-owner-${Date.now()}@example.com`, 'password123');
  const other = await createTestUser(`inspection-get-other-${Date.now()}@example.com`, 'password123');
  if (!owner || !other) throw new Error('Auth Emulator must create test accounts');

  const missingLog = await request.get(documentUrl(`missing-${Date.now()}`), {
    headers: { Authorization: `Bearer ${owner.idToken}` },
  });
  expect(missingLog.status()).toBe(404);

  const foreignLogId = `foreign-log-${Date.now()}`;
  await seedLog(request, foreignLogId, other.localId, 'foreign-vehicle');
  const foreignLog = await request.get(documentUrl(foreignLogId), {
    headers: { Authorization: `Bearer ${owner.idToken}` },
  });
  expect(foreignLog.status()).toBe(403);

  const checklistMissing = await request.get(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/inspectionChecklistStates/missing-${Date.now()}`,
    { headers: { Authorization: `Bearer ${owner.idToken}` } },
  );
  expect(checklistMissing.status()).toBe(404);

  const ownedLogId = `receipt-log-${Date.now()}`;
  await seedLog(request, ownedLogId, owner.localId, 'owned-vehicle');
  const tamperReceipt = await request.patch(
    `${documentUrl(ownedLogId)}?updateMask.fieldPaths=createOperationId`,
    {
      headers: { Authorization: `Bearer ${owner.idToken}` },
      data: { fields: { createOperationId: { stringValue: 'forged-operation' } } },
    },
  );
  expect(tamperReceipt.status()).toBe(403);
  const checklistId = `${owner.localId}_owned-vehicle`;
  const checklistUrl = `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/inspectionChecklistStates/${checklistId}`;
  const seedChecklist = await request.patch(checklistUrl, {
    headers: { Authorization: 'Bearer owner' },
    data: {
      fields: {
        userId: { stringValue: owner.localId },
        vehicleId: { stringValue: 'owned-vehicle' },
        checkedItems: { mapValue: { fields: { brakes: { booleanValue: true } } } },
        updatedAt: { timestampValue: '2026-12-26T00:00:00.000Z' },
        createOperationId: { stringValue: 'original-create-operation' },
        lastMutationOperationId: { stringValue: 'original-create-operation' },
      },
    },
  });
  expect(seedChecklist.ok(), await seedChecklist.text()).toBe(true);
  const tamperChecklistReceipt = await request.patch(
    `${checklistUrl}?updateMask.fieldPaths=createOperationId`,
    {
      headers: { Authorization: `Bearer ${owner.idToken}` },
      data: { fields: { createOperationId: { stringValue: 'forged-checklist-operation' } } },
    },
  );
  expect(tamperChecklistReceipt.status()).toBe(403);

});


test('Inspection log deletion must retain a tombstone instead of physically deleting the document', async ({ request }) => {
  const owner = await createTestUser(`inspection-delete-owner-${Date.now()}@example.com`, 'password123');
  if (!owner) throw new Error('Auth Emulator must create the test account');
  const logId = `inspection-delete-${Date.now()}`;
  await seedLog(request, logId, owner.localId, 'vehicle-delete');

  const deleted = await request.delete(documentUrl(logId), {
    headers: { Authorization: `Bearer ${owner.idToken}` },
  });
  expect(deleted.status()).toBe(403);

  const stillExists = await request.get(documentUrl(logId), {
    headers: { Authorization: `Bearer ${owner.idToken}` },
  });
  expect(stillExists.ok()).toBe(true);
});
